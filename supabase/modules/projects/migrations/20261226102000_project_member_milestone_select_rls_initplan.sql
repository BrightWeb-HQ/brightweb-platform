-- Faster project member and milestone reads for staff under the same permissions.
--
-- The SELECT policies on project_members and project_milestones called
-- is_admin(), is_staff() and is_project_team_member() once for every candidate
-- row. This applies the pattern project_tasks already uses:
--   * (SELECT public.is_admin()) and (SELECT public.is_staff()) are evaluated
--     once per statement. They are STABLE and take no row input.
--   * is_project_team_member(project_id) becomes project_id IN the caller's team
--     project set. Both mean "owns the project, or has a project_members row
--     for it", whatever the member role. project_id is NOT NULL and references
--     projects(id) on both tables, so the set never misses a project or
--     yields NULL.
-- The client branch of the milestone policy depends on the row and is unchanged.
-- Policy names, commands, roles and all write policies are unchanged.

ALTER POLICY "Project staff view project members"
  ON public.project_members
  USING (
    (SELECT public.is_admin())
    OR (
      (SELECT public.is_staff())
      AND project_id IN (SELECT bw_project_access.current_project_team_ids())
    )
  );

ALTER POLICY "Authorized users view project milestones"
  ON public.project_milestones
  USING (
    (SELECT public.is_admin())
    OR (
      (SELECT public.is_staff())
      AND project_id IN (SELECT bw_project_access.current_project_team_ids())
    )
    OR (
      visibility = 'client'
      AND public.can_current_client_view_project(project_id)
    )
  );
