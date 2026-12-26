-- "Send now" and scheduled promotion as one all-or-nothing database operation.

-- Count recipients once per statement and campaign instead of once per row.
-- The row trigger rewrote the campaign row for every recipient, which made one
-- large insert quadratic. As before, only inserts and deletes change the count.
CREATE OR REPLACE FUNCTION public.maintain_marketing_campaign_recipient_counts()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE public.marketing_campaigns AS campaign
    SET total_recipients = campaign.total_recipients + changed.amount
    FROM (
      SELECT recipient.campaign_id, count(*)::integer AS amount
      FROM new_recipients AS recipient
      GROUP BY recipient.campaign_id
    ) AS changed
    WHERE campaign.id = changed.campaign_id;
  ELSE
    UPDATE public.marketing_campaigns AS campaign
    SET total_recipients = GREATEST(0, campaign.total_recipients - changed.amount)
    FROM (
      SELECT recipient.campaign_id, count(*)::integer AS amount
      FROM old_recipients AS recipient
      GROUP BY recipient.campaign_id
    ) AS changed
    WHERE campaign.id = changed.campaign_id;
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.maintain_marketing_campaign_recipient_counts() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_maintain_marketing_campaign_recipient_count
  ON public.marketing_campaign_recipients;
DROP TRIGGER IF EXISTS trg_count_inserted_marketing_campaign_recipients
  ON public.marketing_campaign_recipients;
DROP TRIGGER IF EXISTS trg_count_deleted_marketing_campaign_recipients
  ON public.marketing_campaign_recipients;
CREATE TRIGGER trg_count_inserted_marketing_campaign_recipients
AFTER INSERT ON public.marketing_campaign_recipients
REFERENCING NEW TABLE AS new_recipients
FOR EACH STATEMENT
EXECUTE FUNCTION public.maintain_marketing_campaign_recipient_counts();
CREATE TRIGGER trg_count_deleted_marketing_campaign_recipients
AFTER DELETE ON public.marketing_campaign_recipients
REFERENCING OLD TABLE AS old_recipients
FOR EACH STATEMENT
EXECUTE FUNCTION public.maintain_marketing_campaign_recipient_counts();
DROP FUNCTION IF EXISTS public.maintain_marketing_campaign_recipient_count();

-- Who a campaign reaches right now: topic opt-ins, narrowed by its segment.
-- Without a segment, suppressed opt-ins are returned so they can be recorded.
CREATE OR REPLACE FUNCTION public.marketing_campaign_audience(p_campaign_id uuid)
RETURNS TABLE (contact_id uuid, email text, suppressed boolean)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_topic_id uuid;
  v_segment_id uuid;
  v_rule jsonb := '{"excludeSuppressed": false}'::jsonb;
BEGIN
  SELECT campaign.topic_id, campaign.segment_id INTO v_topic_id, v_segment_id
  FROM public.marketing_campaigns AS campaign
  WHERE campaign.id = p_campaign_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Campaign not found.'; END IF;

  IF v_segment_id IS NOT NULL THEN
    SELECT COALESCE(segment.rule_json, '{}'::jsonb) INTO v_rule
    FROM public.marketing_segments AS segment
    WHERE segment.id = v_segment_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Segment not found.'; END IF;
  END IF;

  RETURN QUERY
  SELECT match.contact_id, match.email, match.suppressed
  FROM public.marketing_segment_matches(v_rule) AS match
  WHERE match.contact_id IN (
    SELECT subscription.contact_id
    FROM public.marketing_subscriptions AS subscription
    WHERE subscription.topic_id = v_topic_id AND subscription.status = 'subscribed'
  );
END;
$$;

-- Adds the missing recipients of a campaign. total counts every recipient row;
-- queued and suppressed describe the current audience.
CREATE OR REPLACE FUNCTION public.expand_marketing_campaign_recipients(p_campaign_id uuid)
RETURNS TABLE (total bigint, queued bigint, suppressed bigint)
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_queued bigint;
  v_suppressed bigint;
BEGIN
  WITH audience AS MATERIALIZED (
    SELECT * FROM public.marketing_campaign_audience(p_campaign_id)
  ), added AS (
    INSERT INTO public.marketing_campaign_recipients (campaign_id, contact_id, email, status)
    SELECT p_campaign_id, person.contact_id, person.email,
      CASE WHEN person.suppressed THEN 'suppressed' ELSE 'queued' END
    FROM audience AS person
    ON CONFLICT (campaign_id, contact_id) DO NOTHING
  )
  SELECT
    count(*) FILTER (WHERE NOT person.suppressed),
    count(*) FILTER (WHERE person.suppressed)
  INTO v_queued, v_suppressed
  FROM audience AS person;

  RETURN QUERY
  SELECT count(*), v_queued, v_suppressed
  FROM public.marketing_campaign_recipients AS recipient
  WHERE recipient.campaign_id = p_campaign_id;
END;
$$;

-- Queues the audience and starts delivery in one transaction, so a lost
-- connection or timeout leaves the campaign exactly as it was.
-- "Send now" omits p_due_at. The worker passes its clock and gets no row back
-- when the campaign was canceled, moved, or started since it was listed.
CREATE OR REPLACE FUNCTION public.send_marketing_campaign(
  p_campaign_id uuid,
  p_due_at timestamptz DEFAULT NULL
)
RETURNS SETOF public.marketing_campaigns
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_campaign public.marketing_campaigns;
BEGIN
  SELECT * INTO v_campaign
  FROM public.marketing_campaigns AS campaign
  WHERE campaign.id = p_campaign_id
  FOR UPDATE;

  IF p_due_at IS NOT NULL THEN
    IF NOT FOUND
      OR v_campaign.status <> 'scheduled'
      OR v_campaign.scheduled_at IS NULL
      OR v_campaign.scheduled_at > p_due_at
    THEN
      RETURN;
    END IF;
  ELSIF NOT FOUND THEN
    RAISE EXCEPTION 'Campaign not found.';
  ELSIF v_campaign.status NOT IN ('draft', 'scheduled') THEN
    RAISE EXCEPTION 'Only draft or scheduled campaigns can be sent.';
  END IF;

  -- Sends interrupted before this migration could leave queued rows on a draft.
  -- Anyone no longer in the audience is kept but not emailed.
  IF EXISTS (
    SELECT 1 FROM public.marketing_campaign_recipients AS recipient
    WHERE recipient.campaign_id = p_campaign_id AND recipient.status = 'queued'
  ) THEN
    WITH audience AS MATERIALIZED (
      SELECT person.contact_id FROM public.marketing_campaign_audience(p_campaign_id) AS person
    )
    UPDATE public.marketing_campaign_recipients AS recipient
    SET status = 'skipped', error = 'Not in the campaign audience when it was sent.', next_attempt_at = NULL
    WHERE recipient.campaign_id = p_campaign_id
      AND recipient.status = 'queued'
      AND NOT EXISTS (SELECT 1 FROM audience WHERE audience.contact_id = recipient.contact_id);
  END IF;

  PERFORM public.expand_marketing_campaign_recipients(p_campaign_id);

  RETURN QUERY
  UPDATE public.marketing_campaigns AS campaign
  SET status = 'sending', scheduled_at = NULL
  WHERE campaign.id = p_campaign_id
  RETURNING campaign.*;
END;
$$;

REVOKE ALL ON FUNCTION public.marketing_campaign_audience(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.expand_marketing_campaign_recipients(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.send_marketing_campaign(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.marketing_campaign_audience(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.expand_marketing_campaign_recipients(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.send_marketing_campaign(uuid, timestamptz) TO service_role;
