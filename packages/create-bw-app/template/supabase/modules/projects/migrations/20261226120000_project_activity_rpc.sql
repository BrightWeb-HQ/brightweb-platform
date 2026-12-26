-- Read one project's activity without checking every project's events.
--
-- payload->>'project_id' = '...' is not a leakproof condition, so row-level
-- security had to run can_view_app_activity_event() on every project event in
-- the app before the filter applied. An index on that expression alone cannot
-- help for the same reason.
--
-- The work is split in two so that visibility rules stay where they are:
--   * a private helper finds the ids of the events that name the project. It
--     returns ids only and lives in a schema the API does not expose.
--   * the public function reads those ids as the caller. Every policy on
--     app_activity_events still decides which of them are visible, including
--     policies an app has customized. Matching on the primary key is leakproof,
--     so only this project's events are checked.
--
-- app_activity_events keeps its columns, grants, policies and Realtime payload.

-- left() keeps the index entry small whatever a payload contains, so an insert
-- with an oversized project_id still succeeds. A uuid is 36 characters long.
CREATE INDEX idx_app_activity_events_payload_project
  ON public.app_activity_events ((left(payload->>'project_id', 36)))
  WHERE domain = 'projects';

CREATE SCHEMA bw_project_activity;
REVOKE ALL ON SCHEMA bw_project_activity FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA bw_project_activity TO authenticated, service_role;

CREATE FUNCTION bw_project_activity.event_ids(p_project_id uuid)
RETURNS uuid[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  -- An event names its project in the payload, or in the older entity columns.
  -- UNION removes the events that do both.
  SELECT coalesce(array_agg(matched.id), '{}')
  FROM (
    SELECT event.id
    FROM public.app_activity_events event
    WHERE event.domain = 'projects'
      AND left(event.payload->>'project_id', 36) = p_project_id::text
      AND event.payload->>'project_id' = p_project_id::text
    UNION
    SELECT event.id
    FROM public.app_activity_events event
    WHERE event.domain = 'projects'
      AND event.entity_table = 'projects'
      AND event.entity_id = p_project_id
  ) matched
$$;

COMMENT ON FUNCTION bw_project_activity.event_ids(uuid) IS
  'Ids of the events that name a project, before visibility checks. Not an API: callers must read the rows under RLS.';

REVOKE ALL ON FUNCTION bw_project_activity.event_ids(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION bw_project_activity.event_ids(uuid) TO authenticated, service_role;

CREATE FUNCTION public.get_project_activity(
  p_project_id uuid,
  p_limit integer DEFAULT 50,
  p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_event_ids uuid[];
BEGIN
  IF p_project_id IS NULL
     OR p_limit IS NULL OR p_limit < 1 OR p_limit > 100
     OR p_offset IS NULL OR p_offset < 0 THEN
    RAISE EXCEPTION 'Invalid project activity window' USING ERRCODE = '22023';
  END IF;

  v_event_ids := bw_project_activity.event_ids(p_project_id);

  RETURN (
    WITH visible AS MATERIALIZED (
      SELECT event.id, event.created_at, event.event_type, event.summary, event.payload, event.actor_profile_id
      FROM public.app_activity_events event
      WHERE event.id = ANY (v_event_ids)
    ), page AS (
      SELECT * FROM visible ORDER BY created_at DESC, id DESC LIMIT p_limit OFFSET p_offset
    )
    SELECT jsonb_build_object(
      'total', (SELECT count(*) FROM visible),
      'items', coalesce((SELECT jsonb_agg(to_jsonb(page) ORDER BY page.created_at DESC, page.id DESC) FROM page), '[]'::jsonb)
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_project_activity(uuid, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_project_activity(uuid, integer, integer) TO authenticated, service_role;
