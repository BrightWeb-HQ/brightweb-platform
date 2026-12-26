-- One database matcher for audience rules, and the segment preview built on it.
--
-- The rules mirror resolveSegmentContacts in @brightweblabs/module-marketing:
-- * emails are trimmed and lowercased the way JavaScript does it: the explicit
--   character list is String.prototype.trim's, and the ICU root locale matches
--   toLowerCase for non-ASCII letters whatever the database collation is;
-- * fields are ANDed, topicIds matches ANY selected topic;
-- * suppressed people are excluded unless excludeSuppressed is exactly false.
-- Rule validation stays in the application, before these functions are called.
--
-- Values are parsed once and every call is planned with them, so filters a rule
-- does not use cost nothing.
CREATE OR REPLACE FUNCTION public.marketing_segment_matches(p_rule jsonb)
RETURNS TABLE (
  contact_id uuid,
  email text,
  name text,
  created_at timestamptz,
  suppressed boolean
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
SET plan_cache_mode = force_custom_plan
AS $$
DECLARE
  v_space CONSTANT text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  v_topic_ids uuid[];
  v_language text := NULLIF(p_rule ->> 'preferredLanguage', '');
  v_created_after timestamptz := (p_rule ->> 'createdAfter')::timestamptz;
  v_created_before timestamptz := (p_rule ->> 'createdBefore')::timestamptz;
  -- Fixed 24-hour days, so the window does not move with the session time zone.
  v_engaged_since timestamptz := now() - (p_rule ->> 'engagedWithinDays')::numeric::integer * interval '24 hours';
  v_engagement_type text := p_rule ->> 'engagementType';
  v_exclude_suppressed boolean := (p_rule -> 'excludeSuppressed') IS DISTINCT FROM 'false'::jsonb;
BEGIN
  IF jsonb_typeof(p_rule -> 'topicIds') <> 'null' THEN
    v_topic_ids := NULLIF(ARRAY(
      SELECT topic.value::uuid FROM jsonb_array_elements_text(p_rule -> 'topicIds') AS topic(value)
    ), '{}'::uuid[]);
  END IF;

  RETURN QUERY
  WITH blocked AS MATERIALIZED (
    SELECT DISTINCT lower(btrim(suppression.email, v_space) COLLATE "und-x-icu") AS email
    FROM public.marketing_suppressions AS suppression
  ), candidates AS (
    SELECT
      contact.id,
      lower(btrim(contact.email, v_space) COLLATE "und-x-icu") AS email,
      btrim(concat_ws(' ', NULLIF(contact.first_name, ''), NULLIF(contact.last_name, '')), v_space) AS name,
      contact.created_at
    FROM public.crm_contacts AS contact
    WHERE btrim(contact.email, v_space) <> ''
      AND (v_created_after IS NULL OR contact.created_at >= v_created_after)
      AND (v_created_before IS NULL OR contact.created_at <= v_created_before)
      AND (v_topic_ids IS NULL OR contact.id IN (
        SELECT subscription.contact_id
        FROM public.marketing_subscriptions AS subscription
        WHERE subscription.status = 'subscribed' AND subscription.topic_id = ANY (v_topic_ids)
      ))
      AND (v_engaged_since IS NULL OR contact.id IN (
        SELECT event.contact_id
        FROM public.marketing_message_events AS event
        WHERE event.occurred_at >= v_engaged_since
          AND event.contact_id IS NOT NULL
          AND (v_engagement_type IS NULL OR event.event_type = v_engagement_type)
      ))
      AND (v_language IS NULL OR contact.id IN (
        SELECT settings.contact_id
        FROM public.marketing_contact_settings AS settings
        WHERE settings.preferred_language = v_language
      ))
  )
  SELECT
    candidate.id,
    candidate.email,
    candidate.name,
    candidate.created_at,
    blocked.email IS NOT NULL
  FROM candidates AS candidate
  LEFT JOIN blocked ON blocked.email = candidate.email
  WHERE NOT v_exclude_suppressed OR blocked.email IS NULL;
END;
$$;

-- The match count and the newest p_limit matches, always as one row.
CREATE OR REPLACE FUNCTION public.preview_marketing_segment(p_rule jsonb, p_limit bigint)
RETURNS TABLE (match_count bigint, sample jsonb)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  WITH matches AS MATERIALIZED (
    SELECT * FROM public.marketing_segment_matches(p_rule)
  ), newest AS (
    SELECT * FROM matches ORDER BY created_at DESC, contact_id ASC LIMIT p_limit
  )
  SELECT
    (SELECT count(*) FROM matches),
    (SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object('id', contact_id, 'email', email, 'name', name)
        ORDER BY created_at DESC, contact_id ASC
      ),
      '[]'::jsonb
    ) FROM newest);
$$;

-- Reached only through the staff/admin-gated package routes, which use the
-- service-role client. SECURITY INVOKER adds no access of its own.
REVOKE ALL ON FUNCTION public.marketing_segment_matches(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.preview_marketing_segment(jsonb, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.marketing_segment_matches(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.preview_marketing_segment(jsonb, bigint) TO service_role;
