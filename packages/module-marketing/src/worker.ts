import { expandCampaignRecipients, getCampaign } from "./campaigns";
import type {
  MarketingEmailMessage,
  MarketingEmailResult,
  MarketingEmailSender,
} from "./email/types";
import {
  processDueWorkflowRuns,
  scanActivityTriggers,
} from "./workflows";

type WorkerClient = {
  from: (table: string) => any;
  rpc: (fn: string, args: Record<string, unknown>) => Promise<{
    data: unknown;
    error: { message?: string } | null;
  }>;
};

type RecipientRow = {
  id: string;
  campaign_id: string;
  contact_id: string | null;
  email: string;
  attempt_count: number;
  next_attempt_at?: string | null;
  updated_at?: string;
};

const MAX_DELIVERY_ATTEMPTS = 3;
const QUERY_CHUNK_SIZE = 200;
const DELIVERY_UPDATE_CONCURRENCY = 20;

export type MarketingWorkerDependencies = {
  supabase: unknown;
  sender: MarketingEmailSender;
  now?: () => Date;
  publicAppUrl?: string | null;
  maxCampaigns?: number;
};

export type MarketingWorkerResult = {
  promotedCampaigns: number;
  processedCampaigns: number;
  claimed: number;
  sent: number;
  failed: number;
  activityEventsScanned: number;
  workflowRunsEnqueued: number;
  workflowRunsClaimed: number;
  workflowRunsCompleted: number;
  workflowRunsFailed: number;
};

function db(supabase: unknown) {
  return supabase as WorkerClient;
}

function throwIfError(error: { message?: string } | null | undefined) {
  if (error) throw new Error(error.message || "Marketing worker database request failed.");
}

function retryAt(now: Date, attemptCount: number) {
  const delayMinutes = Math.min(24 * 60, 2 ** Math.max(0, attemptCount - 1));
  return new Date(now.getTime() + delayMinutes * 60_000).toISOString();
}

function chunks<T>(values: T[], size = QUERY_CHUNK_SIZE): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < values.length; index += size) {
    result.push(values.slice(index, index + size));
  }
  return result;
}

async function mapWithConcurrency<T>(
  values: T[],
  concurrency: number,
  task: (value: T, index: number) => Promise<void>,
) {
  let nextIndex = 0;
  await Promise.all(Array.from(
    { length: Math.min(concurrency, values.length) },
    async () => {
      while (nextIndex < values.length) {
        const index = nextIndex;
        nextIndex += 1;
        await task(values[index]!, index);
      }
    },
  ));
}

async function promoteScheduledCampaigns(
  dependencies: MarketingWorkerDependencies,
  now: Date,
) {
  const result = await db(dependencies.supabase)
    .from("marketing_campaigns")
    .select("id")
    .eq("status", "scheduled")
    .lte("scheduled_at", now.toISOString())
    .order("scheduled_at", { ascending: true })
    .limit(Math.max(1, dependencies.maxCampaigns ?? 25));
  throwIfError(result.error);

  let promoted = 0;
  for (const row of (result.data ?? []) as Array<{ id: string }>) {
    await expandCampaignRecipients(dependencies.supabase, row.id);
    const update = await db(dependencies.supabase)
      .from("marketing_campaigns")
      .update({ status: "sending", scheduled_at: null })
      .eq("id", row.id)
      .eq("status", "scheduled")
      .select("id");
    throwIfError(update.error);
    if ((update.data ?? []).length) promoted += 1;
  }
  return promoted;
}

async function unsubscribeTokens(
  supabase: unknown,
  rows: RecipientRow[],
): Promise<Map<string, string>> {
  const contactIds = Array.from(new Set(
    rows.map((row) => row.contact_id).filter((id): id is string => Boolean(id)),
  ));
  if (!contactIds.length) return new Map();
  const tokens = new Map<string, string>();
  for (const contactIdChunk of chunks(contactIds)) {
    const result = await db(supabase)
      .from("marketing_contact_settings")
      .select("contact_id,unsubscribe_token")
      .in("contact_id", contactIdChunk);
    throwIfError(result.error);
    for (const row of (result.data ?? []) as Array<{ contact_id: string; unsubscribe_token: string }>) {
      tokens.set(row.contact_id, row.unsubscribe_token);
    }
  }
  return tokens;
}

function messageForRecipient(
  campaign: NonNullable<Awaited<ReturnType<typeof getCampaign>>>,
  recipient: RecipientRow,
  token: string | undefined,
  publicAppUrl: string | null | undefined,
): MarketingEmailMessage {
  const unsubscribeUrl = token && publicAppUrl
    ? `${publicAppUrl.replace(/\/+$/, "")}/api/marketing/unsubscribe/${token}`
    : null;
  return {
    to: recipient.email,
    subject: campaign.subject,
    html: campaign.bodyHtml,
    text: campaign.bodyText,
    fromName: campaign.fromName,
    fromEmail: campaign.fromEmail,
    headers: unsubscribeUrl
      ? {
        "List-Unsubscribe": `<${unsubscribeUrl}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      }
      : undefined,
    tags: [
      { name: "campaign_id", value: campaign.id },
      { name: "recipient_id", value: recipient.id },
    ],
  };
}

async function applyDeliveryResult(
  supabase: unknown,
  recipient: RecipientRow,
  result: MarketingEmailResult,
  now: Date,
) {
  const payload = result.ok
    ? {
      status: "sent",
      provider_message_id: result.providerMessageId,
      error: null,
      next_attempt_at: null,
      sent_at: now.toISOString(),
    }
    : {
      status: "failed",
      error: result.error.slice(0, 2000),
      next_attempt_at: retryAt(now, recipient.attempt_count),
    };
  const update = await db(supabase)
    .from("marketing_campaign_recipients")
    .update(payload)
    .eq("id", recipient.id)
    .eq("status", "sending");
  throwIfError(update.error);
}

async function emailableRecipients(
  supabase: unknown,
  topicId: string,
  recipients: RecipientRow[],
) {
  const contactIds = Array.from(new Set(
    recipients.map((recipient) => recipient.contact_id).filter((id): id is string => Boolean(id)),
  ));
  const subscribedContactIds = new Set<string>();
  const currentEmails = new Map<string, string>();
  for (const contactIdChunk of chunks(contactIds)) {
    const [subscriptions, contacts] = await Promise.all([
      db(supabase)
        .from("marketing_subscriptions")
        .select("contact_id")
        .in("contact_id", contactIdChunk)
        .eq("topic_id", topicId)
        .eq("status", "subscribed"),
      db(supabase)
        .from("crm_contacts")
        .select("id,email")
        .in("id", contactIdChunk)
        .not("email", "is", null),
    ]);
    throwIfError(subscriptions.error);
    throwIfError(contacts.error);
    for (const row of (subscriptions.data ?? []) as Array<{ contact_id: string }>) {
      subscribedContactIds.add(row.contact_id);
    }
    for (const row of (contacts.data ?? []) as Array<{ id: string; email: string }>) {
      currentEmails.set(row.id, row.email.trim().toLowerCase());
    }
  }

  const candidateEmails = Array.from(new Set(recipients.flatMap((recipient) => {
    const values = [recipient.email.trim().toLowerCase()];
    if (recipient.contact_id && currentEmails.has(recipient.contact_id)) {
      values.push(currentEmails.get(recipient.contact_id)!);
    }
    return values.filter(Boolean);
  })));
  const suppressedEmails = new Set<string>();
  for (const emailChunk of chunks(candidateEmails)) {
    const result = await db(supabase)
      .from("marketing_suppressions")
      .select("email")
      .in("email", emailChunk);
    throwIfError(result.error);
    for (const row of (result.data ?? []) as Array<{ email: string }>) {
      suppressedEmails.add(row.email.trim().toLowerCase());
    }
  }

  const allowed: RecipientRow[] = [];
  const rejectedIds: string[] = [];
  for (const recipient of recipients) {
    const queuedEmail = recipient.email.trim().toLowerCase();
    const currentEmail = recipient.contact_id ? currentEmails.get(recipient.contact_id) : queuedEmail;
    const emailable = recipient.contact_id
      ? subscribedContactIds.has(recipient.contact_id)
        && Boolean(currentEmail)
        && currentEmail === queuedEmail
        && !suppressedEmails.has(queuedEmail)
      : Boolean(queuedEmail) && !suppressedEmails.has(queuedEmail);
    if (emailable) {
      allowed.push(recipient);
    } else {
      rejectedIds.push(recipient.id);
    }
  }
  for (const recipientIdChunk of chunks(rejectedIds)) {
    const update = await db(supabase)
      .from("marketing_campaign_recipients")
      .update({
        status: "suppressed",
        error: "Consent or suppression changed before delivery.",
        next_attempt_at: null,
      })
      .in("id", recipientIdChunk)
      .eq("status", "sending");
    throwIfError(update.error);
  }
  return allowed;
}

async function countRecipients(supabase: unknown, campaignId: string, status: string) {
  const result = await db(supabase)
    .from("marketing_campaign_recipients")
    .select("id", { count: "exact", head: true })
    .eq("campaign_id", campaignId)
    .eq("status", status);
  throwIfError(result.error);
  // A failed HEAD request can arrive without an error body, so never read "no count" as zero.
  if (typeof result.count !== "number") {
    throw new Error("Campaign recipients could not be counted.");
  }
  return result.count as number;
}

async function refreshCampaignState(supabase: unknown, campaignId: string, now: Date) {
  const campaign = await db(supabase)
    .from("marketing_campaigns")
    .select("updated_at")
    .eq("id", campaignId)
    .eq("status", "sending")
    .maybeSingle();
  throwIfError(campaign.error);
  if (!campaign.data) return;
  const updatedAt = campaign.data.updated_at;

  // One query, so a recipient moving between these states cannot slip past it.
  const unfinished = await db(supabase)
    .from("marketing_campaign_recipients")
    .select("id")
    .eq("campaign_id", campaignId)
    .or(`status.in.(queued,sending),and(status.eq.failed,attempt_count.lt.${MAX_DELIVERY_ATTEMPTS})`)
    .limit(1);
  throwIfError(unfinished.error);
  if (!Array.isArray(unfinished.data)) {
    throw new Error("Campaign recipients could not be checked.");
  }
  const queueDrained = unfinished.data.length === 0;

  // Counted after the check, so a finished campaign keeps its final totals.
  const sentCount = await countRecipients(supabase, campaignId, "sent");
  const failedCount = await countRecipients(supabase, campaignId, "failed");
  let update = db(supabase)
    .from("marketing_campaigns")
    .update({
      sent_count: sentCount,
      failed_count: failedCount,
      ...(queueDrained ? { status: "sent", sent_at: now.toISOString() } : {}),
    })
    .eq("id", campaignId)
    .eq("status", "sending");
  // Retrying failures or adding recipients touches the campaign. If that happened since the
  // check, leave it sending: the next worker run looks again.
  if (queueDrained) update = update.eq("updated_at", updatedAt);
  const updated = await update;
  throwIfError(updated.error);
}

export async function runMarketingWorker(
  dependencies: MarketingWorkerDependencies,
): Promise<MarketingWorkerResult> {
  const now = (dependencies.now ?? (() => new Date()))();
  const promotedCampaigns = await promoteScheduledCampaigns(dependencies, now);
  const campaignResult = await db(dependencies.supabase)
    .from("marketing_campaigns")
    .select("id,batch_size,rate_per_minute")
    .eq("status", "sending")
    .order("updated_at", { ascending: true })
    .limit(Math.max(1, dependencies.maxCampaigns ?? 25));
  throwIfError(campaignResult.error);

  const totals: MarketingWorkerResult = {
    promotedCampaigns,
    processedCampaigns: 0,
    claimed: 0,
    sent: 0,
    failed: 0,
    activityEventsScanned: 0,
    workflowRunsEnqueued: 0,
    workflowRunsClaimed: 0,
    workflowRunsCompleted: 0,
    workflowRunsFailed: 0,
  };

  for (const row of (campaignResult.data ?? []) as Array<{
    id: string;
    batch_size: number;
    rate_per_minute: number | null;
  }>) {
    const campaign = await getCampaign(dependencies.supabase, row.id);
    if (!campaign || campaign.status !== "sending") continue;
    const batchSize = Math.max(
      1,
      Math.min(1000, row.batch_size, row.rate_per_minute ?? row.batch_size),
    );
    const claim = await db(dependencies.supabase).rpc(
      "claim_marketing_campaign_recipients",
      {
        target_campaign_id: row.id,
        claim_limit: batchSize,
        claim_time: now.toISOString(),
      },
    );
    throwIfError(claim.error);
    const claimedRecipients = (claim.data ?? []) as RecipientRow[];
    totals.processedCampaigns += 1;
    totals.claimed += claimedRecipients.length;
    if (!claimedRecipients.length) {
      await refreshCampaignState(dependencies.supabase, row.id, now);
      continue;
    }

    const recipients = await emailableRecipients(
      dependencies.supabase,
      campaign.topicId,
      claimedRecipients,
    );
    if (!recipients.length) {
      await refreshCampaignState(dependencies.supabase, row.id, now);
      continue;
    }
    const tokens = await unsubscribeTokens(dependencies.supabase, recipients);
    let results: MarketingEmailResult[];
    try {
      results = await dependencies.sender.sendBatch(
        recipients.map((recipient) => messageForRecipient(
          campaign,
          recipient,
          recipient.contact_id ? tokens.get(recipient.contact_id) : undefined,
          dependencies.publicAppUrl,
        )),
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "Email sender failed.";
      results = recipients.map(() => ({ ok: false, error: message }));
    }

    await mapWithConcurrency(recipients, DELIVERY_UPDATE_CONCURRENCY, async (recipient, index) => {
      const result = results[index] ?? {
        ok: false as const,
        error: "Email sender returned no result.",
      };
      await applyDeliveryResult(
        dependencies.supabase,
        recipient,
        result,
        now,
      );
      if (result.ok) totals.sent += 1;
      else totals.failed += 1;
    });
    await refreshCampaignState(dependencies.supabase, row.id, now);
  }

  const activity = await scanActivityTriggers(dependencies.supabase, { limit: 100 });
  const workflows = await processDueWorkflowRuns(
    dependencies.supabase,
    {
      sender: dependencies.sender,
      now: dependencies.now,
    },
    { limit: 25 },
  );
  totals.activityEventsScanned = activity.scanned;
  totals.workflowRunsEnqueued = activity.enqueued;
  totals.workflowRunsClaimed = workflows.claimed;
  totals.workflowRunsCompleted = workflows.completed;
  totals.workflowRunsFailed = workflows.failed;
  return totals;
}
