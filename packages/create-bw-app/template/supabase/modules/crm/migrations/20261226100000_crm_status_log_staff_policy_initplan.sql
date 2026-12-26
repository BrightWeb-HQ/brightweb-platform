-- Evaluate the Staff check on the CRM status log once per statement instead of
-- once per row. The CRM dashboard reads recent status changes through
-- public.get_crm_contact_stats(), which runs with the caller's rights, and the
-- old USING clause called public.is_staff() (and its role lookup) for each row.
-- public.is_staff() is STABLE and takes no row input, so wrapping it in a
-- scalar subquery lets PostgreSQL run it as an InitPlan with the same answer
-- for the whole statement. Role changes and revocations still apply from the
-- caller's next statement, exactly as before.
-- The policy keeps its name, command (SELECT), role (authenticated) and
-- permissive mode; ALTER POLICY changes only USING.
ALTER POLICY "Staff view crm status log"
  ON public.crm_status_log
  USING ((SELECT public.is_staff()));
