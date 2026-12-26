-- Aggregate a segment's campaigns in one statement. A recipient counts once
-- across the whole set, so per-campaign unique counts cannot be summed instead.
CREATE OR REPLACE FUNCTION public.get_marketing_campaign_set_metrics(p_campaign_ids uuid[])
RETURNS TABLE (
  sent_count bigint,
  delivered_count bigint,
  opened_count bigint,
  clicked_count bigint,
  unsubscribed_count bigint,
  bounced_count bigint,
  complained_count bigint,
  raw_sent_count bigint,
  raw_delivered_count bigint,
  raw_opened_count bigint,
  raw_clicked_count bigint,
  raw_unsubscribed_count bigint,
  raw_bounced_count bigint,
  raw_complained_count bigint,
  queued_count bigint,
  sending_count bigint,
  recipient_sent_count bigint,
  failed_count bigint,
  suppressed_count bigint,
  skipped_count bigint
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  WITH recipient_counts AS (
    SELECT
      count(*) FILTER (WHERE sent_at IS NOT NULL) AS sent_count,
      count(*) FILTER (WHERE status = 'queued') AS queued_count,
      count(*) FILTER (WHERE status = 'sending') AS sending_count,
      count(*) FILTER (WHERE status = 'sent') AS recipient_sent_count,
      count(*) FILTER (WHERE status = 'failed') AS failed_count,
      count(*) FILTER (WHERE status = 'suppressed') AS suppressed_count,
      count(*) FILTER (WHERE status = 'skipped') AS skipped_count
    FROM public.marketing_campaign_recipients
    WHERE campaign_id = ANY (p_campaign_ids)
  ),
  event_counts AS (
    SELECT
      count(DISTINCT coalesce(recipient_id, id)) FILTER (WHERE event_type = 'delivered') AS delivered_count,
      count(DISTINCT coalesce(recipient_id, id)) FILTER (WHERE event_type = 'opened') AS opened_count,
      count(DISTINCT coalesce(recipient_id, id)) FILTER (WHERE event_type = 'clicked') AS clicked_count,
      count(DISTINCT coalesce(recipient_id, id)) FILTER (WHERE event_type = 'unsubscribed') AS unsubscribed_count,
      count(DISTINCT coalesce(recipient_id, id)) FILTER (WHERE event_type = 'bounced') AS bounced_count,
      count(DISTINCT coalesce(recipient_id, id)) FILTER (WHERE event_type = 'complained') AS complained_count,
      count(*) FILTER (WHERE event_type = 'sent') AS raw_sent_count,
      count(*) FILTER (WHERE event_type = 'delivered') AS raw_delivered_count,
      count(*) FILTER (WHERE event_type = 'opened') AS raw_opened_count,
      count(*) FILTER (WHERE event_type = 'clicked') AS raw_clicked_count,
      count(*) FILTER (WHERE event_type = 'unsubscribed') AS raw_unsubscribed_count,
      count(*) FILTER (WHERE event_type = 'bounced') AS raw_bounced_count,
      count(*) FILTER (WHERE event_type = 'complained') AS raw_complained_count
    FROM public.marketing_message_events
    WHERE campaign_id = ANY (p_campaign_ids)
  )
  SELECT
    recipients.sent_count,
    events.delivered_count,
    events.opened_count,
    events.clicked_count,
    events.unsubscribed_count,
    events.bounced_count,
    events.complained_count,
    events.raw_sent_count,
    events.raw_delivered_count,
    events.raw_opened_count,
    events.raw_clicked_count,
    events.raw_unsubscribed_count,
    events.raw_bounced_count,
    events.raw_complained_count,
    recipients.queued_count,
    recipients.sending_count,
    recipients.recipient_sent_count,
    recipients.failed_count,
    recipients.suppressed_count,
    recipients.skipped_count
  FROM recipient_counts recipients CROSS JOIN event_counts events;
$$;

REVOKE ALL ON FUNCTION public.get_marketing_campaign_set_metrics(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_marketing_campaign_set_metrics(uuid[]) TO service_role;
