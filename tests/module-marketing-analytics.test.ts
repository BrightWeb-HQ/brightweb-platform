import assert from "node:assert/strict";
import test from "node:test";
import {
  aggregateMarketingMetrics,
  emptyMarketingMetrics,
  getCampaignAnalytics,
  getMarketingOverview,
  getSegmentAnalytics,
} from "../packages/module-marketing/src/analytics";

test("marketing analytics dedupe engagement events to unique recipients", () => {
  const metrics = aggregateMarketingMetrics(5, [
    { id: "delivered-1", recipient_id: "recipient-1", event_type: "delivered" },
    { id: "delivered-2", recipient_id: "recipient-2", event_type: "delivered" },
    { id: "delivered-3", recipient_id: "recipient-3", event_type: "delivered" },
    { id: "delivered-4", recipient_id: "recipient-4", event_type: "delivered" },
    { id: "open-1", recipient_id: "recipient-1", event_type: "opened" },
    { id: "open-2", recipient_id: "recipient-1", event_type: "opened" },
    { id: "open-3", recipient_id: "recipient-2", event_type: "opened" },
    { id: "open-4", recipient_id: "recipient-3", event_type: "opened" },
    { id: "click-1", recipient_id: "recipient-1", event_type: "clicked" },
    { id: "click-2", recipient_id: "recipient-1", event_type: "clicked" },
    { id: "click-3", recipient_id: "recipient-2", event_type: "clicked" },
    { id: "bounce-1", recipient_id: "recipient-5", event_type: "bounced" },
    { id: "unsubscribe-1", recipient_id: "recipient-4", event_type: "unsubscribed" },
    { id: "complaint-1", recipient_id: "recipient-3", event_type: "complained" },
    { id: "ignored", recipient_id: "recipient-1", event_type: "unknown" },
  ]);

  assert.deepEqual(
    {
      sent: metrics.sent,
      delivered: metrics.delivered,
      opened: metrics.opened,
      clicked: metrics.clicked,
      bounced: metrics.bounced,
      unsubscribed: metrics.unsubscribed,
      complained: metrics.complained,
    },
    {
      sent: 5,
      delivered: 4,
      opened: 3,
      clicked: 2,
      bounced: 1,
      unsubscribed: 1,
      complained: 1,
    },
  );
  assert.equal(metrics.openRate, 75);
  assert.equal(metrics.clickRate, 50);
  assert.equal(metrics.bounceRate, 20);
  assert.equal(metrics.unsubRate, 20);
  assert.equal(metrics.complaintRate, 20);
  assert.equal(metrics.rawEventTotals.opened, 4);
  assert.equal(metrics.rawEventTotals.clicked, 3);
});

test("marketing analytics uses sent as the engagement base before delivery events arrive", () => {
  const metrics = aggregateMarketingMetrics(4, [
    { id: "open-1", recipient_id: "recipient-1", event_type: "opened" },
    { id: "click-1", recipient_id: "recipient-1", event_type: "clicked" },
  ]);

  assert.equal(metrics.openRate, 25);
  assert.equal(metrics.clickRate, 25);
});

test("empty marketing analytics return stable zero counts and rates", () => {
  assert.deepEqual(aggregateMarketingMetrics(0, []), emptyMarketingMetrics());
});

test("marketing analytics use aggregate RPCs instead of transferring event history", async () => {
  const calls: string[] = [];
  const aggregate = {
    sent_count: 10,
    delivered_count: 8,
    opened_count: 4,
    clicked_count: 2,
    unsubscribed_count: 1,
    bounced_count: 1,
    complained_count: 0,
    raw_sent_count: 10,
    raw_delivered_count: 8,
    raw_opened_count: 6,
    raw_clicked_count: 3,
    raw_unsubscribed_count: 1,
    raw_bounced_count: 1,
    raw_complained_count: 0,
    queued_count: 2,
    sending_count: 1,
    recipient_sent_count: 7,
    failed_count: 0,
    suppressed_count: 0,
    skipped_count: 0,
  };
  const supabase = {
    async rpc(name: string) {
      calls.push(name);
      return { data: [aggregate], error: null };
    },
    from() {
      throw new Error("raw analytics queries must not run when RPCs are installed");
    },
  };

  const overview = await getMarketingOverview(supabase, { sinceDays: 30 });
  const campaign = await getCampaignAnalytics(supabase, "campaign-1");
  assert.equal(overview.openRate, 50);
  assert.equal(campaign.queue.sent, 7);
  assert.deepEqual(calls, ["get_marketing_overview_metrics", "get_marketing_campaign_metrics"]);
});

function segmentClient(rpcResult: { data: unknown; error: { code: string; message: string } | null }) {
  const tables: string[] = [];
  const rpcCalls: Array<[string, unknown]> = [];
  const rows: Record<string, unknown[]> = {
    marketing_campaigns: [{ id: "campaign-1" }, { id: "campaign-2" }],
    marketing_message_events: [
      { id: "event-1", recipient_id: "recipient-1", event_type: "opened" },
      { id: "event-2", recipient_id: "recipient-1", event_type: "opened" },
      { id: "event-3", recipient_id: null, event_type: "opened" },
    ],
  };
  return {
    tables,
    rpcCalls,
    rows,
    async rpc(name: string, params: unknown) {
      rpcCalls.push([name, params]);
      return rpcResult;
    },
    from(table: string) {
      tables.push(table);
      const query: Record<string, unknown> = {
        then: (resolve: (value: unknown) => unknown) =>
          Promise.resolve({ data: rows[table] ?? null, count: 4, error: null }).then(resolve),
      };
      for (const method of ["select", "eq", "in", "not", "order", "range", "limit"]) query[method] = () => query;
      return query;
    },
  };
}

test("segment analytics aggregate all campaigns in one RPC without reading events", async () => {
  const supabase = segmentClient({
    data: [{ sent_count: 4, delivered_count: 4, opened_count: 2, raw_opened_count: 3, queued_count: 5, recipient_sent_count: 4 }],
    error: null,
  });
  const result = await getSegmentAnalytics(supabase, "segment-1");
  assert.deepEqual(supabase.rpcCalls, [
    ["get_marketing_campaign_set_metrics", { p_campaign_ids: ["campaign-1", "campaign-2"] }],
  ]);
  assert.deepEqual(supabase.tables, ["marketing_campaigns"]);
  assert.equal(result.campaignCount, 2);
  assert.equal(result.opened, 2);
  assert.equal(result.rawEventTotals.opened, 3);
  assert.equal(result.openRate, 50);
  assert.deepEqual(result.queue, { queued: 5, sending: 0, sent: 4, failed: 0, suppressed: 0, skipped: 0 });
});

test("segment analytics read events when the RPC is not installed, and only then", async () => {
  for (const code of ["PGRST202", "42883"]) {
    const supabase = segmentClient({ data: null, error: { code, message: "missing function" } });
    const result = await getSegmentAnalytics(supabase, "segment-1");
    assert.equal(result.sent, 4);
    assert.equal(result.opened, 2);
    assert.equal(result.rawEventTotals.opened, 3);
    assert.ok(supabase.tables.includes("marketing_message_events"));
  }
  const denied = segmentClient({ data: null, error: { code: "42501", message: "permission denied" } });
  await assert.rejects(getSegmentAnalytics(denied, "segment-1"), /permission denied/);
  assert.deepEqual(denied.tables, ["marketing_campaigns"]);
});

test("segment analytics without campaigns return zeros and skip the RPC", async () => {
  const supabase = segmentClient({ data: null, error: null });
  supabase.rows.marketing_campaigns = [];
  const result = await getSegmentAnalytics(supabase, "segment-1");
  assert.equal(result.campaignCount, 0);
  assert.equal(result.rawEventTotals.opened, 0);
  assert.deepEqual(supabase.rpcCalls, []);
});
