-- core_notification_count_cap
-- target: core

-- unread_count is exact up to 99; 100 means "100 or more". The shell shows at
-- most "99+", so counting (and permission-checking) the whole feed is wasted.
-- CREATE OR REPLACE keeps the existing service_role-only grants.
CREATE OR REPLACE FUNCTION public.current_notification_summary(p_profile_id uuid)
RETURNS TABLE(seen_at timestamptz, unread_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  WITH notification_state AS (
    SELECT state.alerts_seen_at FROM public.user_notification_state state
    WHERE state.profile_id = p_profile_id LIMIT 1
  )
  SELECT (SELECT alerts_seen_at FROM notification_state), count(*)
  FROM (
    -- No ORDER BY: which 100 events are found does not matter, only how many.
    SELECT 1
    FROM public.app_activity_events event
    WHERE public.can_profile_view_app_activity_event(p_profile_id, event.domain, event.entity_table, event.entity_id, event.payload)
      -- A plain range condition, unlike "IS NULL OR", can use the created_at index.
      AND event.created_at > COALESCE((SELECT alerts_seen_at FROM notification_state), '-infinity'::timestamptz)
      AND (event.actor_profile_id IS NULL OR event.actor_profile_id <> p_profile_id)
      AND NOT EXISTS (
        SELECT 1 FROM public.user_notification_dismissals dismissal
        WHERE dismissal.profile_id = p_profile_id AND dismissal.activity_event_id = event.id
      )
    LIMIT 100
  ) unread
$$;
