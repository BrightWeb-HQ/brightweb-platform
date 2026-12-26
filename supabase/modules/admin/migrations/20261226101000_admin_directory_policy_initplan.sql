-- admin_directory_policy_initplan
-- target: admin

-- The admin users page reads every role assignment and profile it may see. These
-- three SELECT policies looked the caller's own role up again for every row.
-- The lookups are STABLE and take no row input, so a scalar subquery lets
-- PostgreSQL answer them once per statement. Revoking a role still applies from
-- the caller's next statement.
-- The lookups are SECURITY DEFINER, so reading these same tables inside them
-- does not re-enter the policies.
-- A policy that no longer matches the packaged one is left exactly as it is.
do $migration$
declare
  previous_path text := pg_catalog.current_setting('search_path');
begin
  -- Qualify function names when deparsing, so the comparison is exact.
  perform pg_catalog.set_config('search_path', 'pg_catalog', true);

  if exists (
    select 1 from pg_catalog.pg_policies
    where schemaname = 'public' and tablename = 'profiles'
      and policyname = 'Admins can view profiles'
      and cmd = 'SELECT' and permissive = 'PERMISSIVE' and roles = array['authenticated']::name[]
      and qual = 'public.is_admin()'
  ) then
    alter policy "Admins can view profiles" on public.profiles
      using ((select public.is_admin()));
  end if;

  if exists (
    select 1 from pg_catalog.pg_policies
    where schemaname = 'public' and tablename = 'user_role_assignments'
      and policyname = 'Staff can view role assignments'
      and cmd = 'SELECT' and permissive = 'PERMISSIVE' and roles = array['authenticated']::name[]
      and qual = 'public.is_staff()'
  ) then
    alter policy "Staff can view role assignments" on public.user_role_assignments
      using ((select public.is_staff()));
  end if;

  if exists (
    select 1 from pg_catalog.pg_policies
    where schemaname = 'public' and tablename = 'user_role_assignments'
      and policyname = 'Users can view own role assignments'
      and cmd = 'SELECT' and permissive = 'PERMISSIVE' and roles = array['authenticated']::name[]
      and qual = '(profile_id = public.current_profile_id())'
  ) then
    alter policy "Users can view own role assignments" on public.user_role_assignments
      using (profile_id = (select public.current_profile_id()));
  end if;

  perform pg_catalog.set_config('search_path', previous_path, true);
end;
$migration$;
