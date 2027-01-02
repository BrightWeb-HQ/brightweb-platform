# create-bw-app

## 0.28.3

### Patch Changes

- 315ffb0: Install newly introduced platform and module API starters during `bw upgrade` without refreshing customized files. Release-set upgrades now require review for API writes and unresolved missing files, including missing files on a no-op retry.

  `bw doctor` warns when historical profile indexes precede the Admin table they require for a fresh database replay.

## 0.28.2

### Patch Changes

- 8bd1044: Look the caller's role up once per query on the admin users page instead of once per user. The forward Admin migration keeps who can see which profiles and role assignments the same, and leaves customized policies unchanged.
- 6af60d5: "Send now" and scheduled campaigns queue all recipients and start delivery in one database transaction. Large sends start much faster, and an interrupted send leaves the campaign unchanged. If an older interrupted send left people queued who are no longer in the audience, they are kept as `skipped` and not emailed. Saved segment rules are still validated when sending, and their dates must be ISO 8601. Apply `20261226130000_marketing_segment_preview` and `20261226140000_marketing_atomic_send`, in that order; until then, sending works the old way.
- fc3889d: Generated apps include a CRM migration that checks Staff access to the CRM status log once per query instead of once per status change, so the CRM dashboard loads its statistics faster. Who can read the status log stays exactly the same.
- 84f2001: Delete marketing campaigns with many recipients much faster. A new Marketing migration indexes `marketing_message_events.recipient_id`, so the database no longer scans every message event for each deleted recipient. Building the index briefly blocks writes to that table. Results and permissions stay the same.
- e4b26d4: Stop counting unread notifications at 100. A new core migration makes `current_notification_summary` return an exact `unread_count` up to 99, and 100 for "100 or more", instead of permission-checking the whole activity feed on every poll. The alerts menu label and its screen-reader text now say "99+" above 99. Either side can be updated first: an older app shell with the new migration announces 100 when there are more.
- 3d6d0bc: New platform apps load only the BrightWeb components each page uses. The generated `next.config.ts` now lists the BrightWeb UI entry points for the installed modules in Next's `experimental.optimizePackageImports`, so login and the app pages download less JavaScript. `create-bw-app update` adds the setting to existing platform apps that still manage `next.config.ts`; an app that owns the file has to add the lines itself.
- 735cfd5: Open projects and finish task and milestone saves faster in apps with a long project history. A new Projects migration adds an index and a `get_project_activity` function, so a project's activity is found without permission-checking every project event in the app. Who can see an event does not change. The package keeps working before the migration is applied: it falls back to the previous queries.
- 01b325f: Speed up staff reads of their own project memberships and of upcoming milestones when there are many projects, without changing who can see what. A new forward Projects migration checks the caller's admin and staff roles and project memberships once per query instead of once per row.
- dba247f: Build and test against Next.js 16.4.5, which contains the current Next.js security fixes. This changes a development dependency only: runtime dependencies and the supported `next` peer range (`^16.0.0`) stay the same. New apps start on the matching package versions.
- aa1d20d: Compute segment analytics in the database instead of reading every message event into Node. The new `get_marketing_campaign_set_metrics` function is executable by the service role only. Apply `20261226110000_marketing_segment_metrics.sql` to get the faster path; until then, segment analytics keep using the previous queries.
- d7e8542: Segment previews now ask the database for the count and the first names in one call instead of downloading every contact after each rule change. Results are the same. Apply the `20261226130000_marketing_segment_preview` migration to get the faster path; until then, previews keep working the old way.

## 0.28.1

### Patch Changes

- f241bee: Start new apps on module-orgs 0.8.0, module-admin 0.10.0, module-crm 0.18.9 and module-projects 0.21.2.

## 0.28.0

### Minor Changes

- 6e16f1b: Add `bw upgrade --release-set <file> --result-file <file>` for automated client upgrades. The upgrade pins every installed BrightWeb package to the exact version named in a published release set instead of following npm `latest`. It refuses downgrades, packages missing from the set, a CLI version that differs from the set, and any option that widens scope (destructive migrations, migration cutoffs, starter refresh, stale fallbacks). It writes a machine-readable result: `upgraded`, `no-op`, `unsupported` for standalone sites without shared runtime packages, or `blocked`. The result lists package changes, appended and held migrations (flagging destructive and authorization-sensitive SQL) and managed-file drift. It also says whether the change needs human review. Without `--release-set`, `bw upgrade` behaves as before.

### Patch Changes

- 9991b23: Check staff access once per activity query while preserving per-event visibility and session revocation. The forward Core migration leaves customized activity policies unchanged.
- 6e16f1b: Generated apps include a CRM migration that checks Staff access to CRM contacts once per query instead of once per contact. Who can read, change or delete contacts stays exactly the same, and the rules for adding or changing contacts are untouched. Large CRM reports read their contacts faster.
- 6e16f1b: Build the CRM report from a single aggregate database query instead of reading every contact and organization row in pages. The new `get_crm_report_aggregates` function runs with the caller's permissions, so row level security still decides what each person sees. Report values, labels, ordering and recent activity stay the same, and reports are no longer limited to 5000 records. Apps that have not yet applied the new CRM migration keep the previous bounded report until they do. Generated apps include the forward migration.
- e220c5b: Update package repository URLs to `BrightWeb-HQ/brightweb-platform` after the GitHub owner transfer.
- 9991b23: Require a live Supabase session for authenticated Data API requests. Reset rejected browser sessions at login. The forward Core migration revokes sessions for banned accounts, including existing bans, and refuses to replace a different PostgREST pre-request hook.
- 6e16f1b: Let organization members mark tasks ready for staff review with or without a written answer. Clarify the client readiness state and include a forward database migration that preserves submission history and staff acceptance.

  Align member task rails with the shared task sections and fixed action footer, preserve authorized staff data during refresh to prevent flashing, and show recipient filters only for mixed task lists.

  Allow project managers to permanently delete member tasks through a confirmed, revision-checked workflow that removes submissions and review history and supports safe retries.

  Simplify member task rails into task, assignment and planning; move access and visibility actions into secondary disclosures and use plain visibility wording.

- 6e16f1b: Check Staff access to organizations once per query instead of once per organization row, which speeds up reads such as the CRM report. Who can read, add, change or remove organizations stays the same. Generated apps include the forward Orgs migration.
- 544eaa1: Include the MIT license and applicable upstream notices in published packages. New apps receive BRIGHTWEB-NOTICES.md. Updates to apps with a BrightWeb manifest add missing notices and preserve existing local notices.
- 6e16f1b: Speed up project and task reads, including the tasks dashboard, without changing who can see what. A new forward Projects migration checks the caller's admin and staff roles and project memberships once per query instead of once per row.
- 17fbd84: Use neutral examples in public release notes, fixtures and project interface copy. Existing package exports remain available.
- 9991b23: Require a current Supabase session for authenticated activity subscriptions and Storage object operations. The Core migration requires Storage and activity RLS and preserves existing access rules. The activity client closes its channels on sign-out and returns open app tabs to login. Previously issued signed links retain their own expiry.
- 6e16f1b: Load the tasks dashboard with one database call instead of 22. A new forward Projects migration adds `get_tasks_dashboard`, an invoker-rights function, so row-level security, profile scoping, sorting, paging limits and counts stay the same. Databases that have not applied the migration yet keep using the previous queries until they do.

## 0.27.8

### Patch Changes

- d5e1d3b: Document published usage and package and migration provenance checks while retaining the current ownership, destructive-migration and live-database verification safeguards. No runtime behavior changes.

## 0.27.7

### Patch Changes

- 1bad396: Keep generated app dependency defaults and the upgrade compatibility bundle aligned with the unified Projects task UI release.

## 0.27.6

### Patch Changes

- fabd657: Use member terminology for portal accounts and organisation access while retaining CRM contacts and organisations. Make project access and team management actions visible, highlight selected members, and show member identities to existing access managers without changing permissions or role identifiers.

## 0.27.5

### Patch Changes

- 75841f5: Add deliberately authored client tasks within each project's existing organization audience. Draft publication, current-role task capabilities, versioned client submissions and exact-version staff return/accept preserve private internal work and existing project, milestone and member management permissions. Forward SQL keeps legacy tasks internal, retains the same-project milestone invariant and revokes stale selected task grants.
- 75841f5: Retry explicit installation after a failed or incomplete update/upgrade even when package requirements are unchanged. Reuse a completed install only while package, lock, configuration/patch inputs and installed shared versions still match.

  Validate monorepo migration writes under their Supabase owner directory while retaining symlink and traversal protection. Respect the npm registry environment when resolving upgrade versions, aligning metadata with the installation registry.

  Use migration sources matching the requested package release when existing installed modules still contain the previous SQL bundle; refuse unavailable source versions before writing.

  Order fresh SQL assemblies by authored timestamps, preserving dependency order on equal timestamps, so later Core indexes run after the Admin baseline they reference. Existing numbered SQL files are never reordered.

  Recover interrupted migration appends only when the existing file matches the pending module/source and exact SQL hash. Conflicting or duplicate source files reject before further writes; appends refuse to overwrite a concurrently created file.

  Refuse recovery across missing or reordered SQL sources and confine ancestor migration writes to the declared workspace. Preserve leading blank lines during exact-source recovery.

  Preflight app-owned pnpm patch selectors against target shared package versions before any package, scaffold, manifest or SQL writes. Preserve incompatible patches and partial prior state; require a reviewed compatible app patch before installed retry.

- bc43aa4: Reconcile pnpm lockfiles during explicit update and upgrade installations in CI, where an existing lockfile otherwise defaults to frozen mode after dependency inputs change. Keep ordinary and scaffold installation policy unchanged.
- 75841f5: Protect profile identity across browser insert, update and upsert; resolve grants from current confirmed Auth identity and recheck it under transaction locks. Require confirmed first-admin setup and fail closed on conflicting identities. Apply Core/Admin/Orgs identity migrations atomically with checked prerequisites, and refuse invitation operations until their required SQL is installed.
- 75841f5: Ship a forward Projects migration enforcing that each task's optional milestone belongs to the same project, including direct writes and milestone reassignment. Milestone deletion still unlinks tasks without clearing their required project. Invalid existing relationships stop migration with an aggregate preflight result and require a separately reviewed data remediation.
- 75841f5: Include the Projects profile page in the tracked starter inventory so upgrades
  with `--refresh-starters` restore a missing `/account/perfil` route. Preserve
  drifted, app-owned and intentionally skipped pages; refuse untracked custom
  profile conflicts before writing app files.

## 0.27.4

### Patch Changes

- a7dbad1: Display the configured company name beside the client portal logo instead of a hardcoded BrightWeb title. Update the starter compatibility defaults to consume the corrected shell package.
- 0f721b9: Allow module upgrades and additions to append migrations in the containing workspace’s canonical Supabase directory. Keep app writes bounded to the app and reject migration writes outside the nearest workspace/repository boundary or through symlinks.

## 0.27.3

### Patch Changes

- 528d44a: Ship an idempotent admin migration granting authenticated administrators the profile reads required by the shared user directory. Existing consumers receive the forward migration through `bw upgrade`; apply it to their database to restore directory visibility without expanding staff or client access.
- 528d44a: Warn when preserved app-owned scaffold files have unreconciled upstream template changes, including shells that still match an older baseline. Explicitly report that live database objects, applied migrations and authenticated permissions are not verified by local doctor checks.

  Track the projects client profile route in the starter inventory so existing apps can restore `/account/perfil` with `bw upgrade projects --refresh-starters`.

## 0.27.2

### Patch Changes

- e75c7bb: Assign existing organization members through a service-only database transaction so membership, CRM linking, primary-contact selection and pending-invitation reconciliation commit together. Remove snapshot-based compensation that could delete concurrent grants or restore stale roles. Preserve per-person batch outcomes and the client-owned transactional contact hook. Custom asynchronous callbacks must migrate to that hook and explicitly acknowledge database integration before use. Existing applications must apply the new atomic direct-membership migration before upgrading the handlers; new applications include the mirrored migration.
- e75c7bb: Accept invitations through service-only, row-locked database transactions so access, CRM linkage, audit and invitation status commit together. Reuse acceptance during registration and retain identities after uncertain responses for safe retries. Report retained invitations accurately when delivery cleanup fails. New applications include the mirrored migrations; existing applications must apply the Admin/Orgs acceptance migrations and the CRM contact integration migration before using these acceptance handlers. Stock CRM callbacks are recognized through the shared integration contract; custom callbacks fail before mutation until deliberately migrated to a client-owned transactional hook and acknowledged with contactIntegration. Already accepted registration links never create identities or synchronize profile metadata.
- e75c7bb: Save workflow nodes in one service-only transaction, preserving retained node identities across reordering and rolling back deletions if any write fails. Reject foreign, missing or duplicate supplied node IDs. Delete individual nodes through a targeted transaction that preserves concurrent changes to other nodes. Serialize activation with node editing so a concurrent edit cannot activate an empty workflow. Existing applications must apply the atomic_marketing_workflow_nodes migration before upgrading the handlers; fresh applications include the mirrored migration.
- e75c7bb: Preserve app-owned MDX package dependencies during removal, reject unknown migration cursors consistently in diagnostics, and reuse the shared filesystem boundary checks during feature setup.
- e75c7bb: Gate each pending destructive migration after the current cursor, share and validate module-aware generated outputs, and preserve exact-path customization decisions, drift baselines, and removed-module migration history during forced adoption and module remove/re-add transitions.
- e75c7bb: Preflight physical lifecycle targets before writes, preserving app-root aliases while refusing linked or invalid targets. Share exact generated and app-owned file policy with manifest and app-context inventories; preserve create-once customization files and compare managed adapters with their module-selected rendering. Reject unknown migration cursors, use standard semantic-version matching, and refuse module removal while surviving app files retain package imports.
- e75c7bb: Reject stale admin invitation revocations without false audit events, and preserve invitations accepted during failed email delivery cleanup. Distinguish permission failures from missing migrations. Remove unused CRM formatting code and redundant private report result wrappers and guards.

  The bundled core forward migration restricts the privileged profile identity synchronization function to the service role. Auth triggers continue to run under their owner; existing databases must apply this migration to close anonymous/authenticated direct execution.

- e75c7bb: Preserve scaffold baselines and explicit ownership across module addition, removal and upgrade, including overlapping config routes. Returning a file to management now records its canonical template baseline. Legacy update respects owned and skipped files while retaining explicit starter refresh behavior. Reject untracked module overlay collisions before writing application files.

## 0.27.1

### Patch Changes

- ebdc5fc: Establish the same theme, base, components, utilities cascade order before every shared layered stylesheet and starter reset entry point. Independently emitted production CSS chunks can now load in any order without allowing the reset to erase authentication padding, heading typography, or calendar spacing. Existing component layers and client customization remain intact.

## 0.27.0

### Minor Changes

- 18621d6: Add opt-in `bw setup social-media` with an app-owned empty content plan, thin page, and composed navigation. Preflight installed support and safe paths, preserve existing client files on reruns and updates, and support a write-free dry run.

## 0.26.2

### Patch Changes

- b664eb1: Publish the updated BrightWeb package compatibility defaults generated by the dashboard routing release.

## 0.26.1

### Patch Changes

- b62b862: Disambiguate the primary CRM contact organization relationship after enabling multi-organization links.

## 0.26.0

### Minor Changes

- b4a578d: Centralize organization member outcomes, CRM profile linkage, resend support, zero-admin access management, project route orchestration, and exact package and migration provenance checks in the shared BrightWeb packages.

## 0.25.2

### Patch Changes

- cf3dbb2: Publish the shared project access migrations and generated shell permission wiring so existing BrightWeb applications receive the complete `module-projects` 0.18.5 database and UI contract through `bw upgrade`.

## 0.25.1

### Patch Changes

- 97d6b1e: Allow portal clients to be invited without an organization and disable the organization-role selector until an organization is selected.

## 0.25.0

### Minor Changes

- 456e836: Add atomic project setup with participating organizations, internal teams, and explicit organization or selected-client access; introduce narrow client-safe project APIs, client-facing content fields, paused lifecycle support, client-visible metas, and staff-only internal project boundaries. Client-visible metas are now the single source of truth for current and upcoming work, with bounded previews shipped at the non-destructive compatibility boundary before the separate free-text client-next-steps field is removed. Role changes now surface project reassignment requirements cleanly. Add module-scoped migration cutoffs and hold marked destructive migrations during ordinary `bw upgrade`; cleanup now requires the explicit `--include-destructive-migrations` opt-in after the fail-closed enforcement boundary is deployed.

## 0.24.9

### Patch Changes

- Keep the baked-in BrightWeb package compatibility map aligned with the access-management and transactional-email patch releases.

## 0.24.8

### Patch Changes

- 9063aaa: Add client invitations tied to organizations, a CRM organization access page, invitation history, safe organization member role/removal operations, and shared branded invitation and authentication email designs. New CRM starters mount the organization detail route and organization member API handlers.

## 0.24.7

### Patch Changes

- b083ca3: Mount the shared Sonner toaster from every app shell by default, with an escape hatch for custom or disabled toast regions. Remove duplicate route-scoped toaster mounts from generated apps, localize project clipboard feedback, use warning severity for partial admin role changes, add context-specific marketing validation messages, and read Project UI failures only from the public error envelope.

## 0.24.6

### Patch Changes

- 69eb6d5: Replace the clipped dashboard task preview with a responsive attention queue that ranks blocked, overdue, due-today, and due-soon work by priority and deadline. Add honest task totals, paginated full-task loading beyond 100 items, and a Projects-owned canonical dashboard task row. Update generated dashboard clients to request subsequent task pages.

## 0.24.5

### Patch Changes

- 558f1c1: Keep installed module versions in the BrightWeb app manifest synchronized during `bw upgrade`, including before dependencies have been installed locally.

## 0.24.4

### Patch Changes

- 6efe637: Include the new project and task start-date migrations in generated apps and in the standard BrightWeb upgrade path.

## 0.24.3

### Patch Changes

- ce3a271: Make project detail collections use natural three-item previews with truthful counts, viewer-accessible full sheets, one-row loading states, and paginated server-provided activity data.

## 0.24.2

### Patch Changes

- 9e14f38: Keep scaffold manifest hashes current when `bw upgrade` rewrites generator-managed route files.

## 0.24.1

### Patch Changes

- 59af9a7: Ensure `bw upgrade --refresh-starters` installs, refreshes, and tracks deletion routes introduced after an application's original scaffold.

## 0.24.0

### Minor Changes

- 9518642: Add lifecycle-safe deletion UI and APIs for projects, organizations, CRM records, marketing resources, recipients, invitations, and per-user notification dismissal. Generated applications now include the required routes, permission wiring, and database migration.

## 0.23.3

### Patch Changes

- Keep installed module versions in the BrightWeb app manifest synchronized when `bw upgrade` finds package dependencies already current.

## 0.23.2

### Patch Changes

- Mount project-board toolbar controls in generated apps and gate milestone and task actions on authoritative page readiness.

## 0.23.1

### Patch Changes

- 623a114: Include core migrations during full `bw upgrade` runs even though core is represented by the migration cursor rather than the optional module map.

## 0.23.0

### Minor Changes

- Standardize faster cancellable, observable latest-request behavior across collection surfaces; add authoritative CRM organization and joined timeline search plus aggregate dashboard metrics; add paginated Marketing search, filters, create actions, toolbar registration, and lazy analytics loading; preserve useful rows while requests refresh; and scaffold database indexes for contains-search and common filters.

## 0.22.2

### Patch Changes

- 2312a99: Add staff-facing consent-topic creation, editing, activation, and ordering with scaffolded API routes. Aggregate project task counters in a security-invoker database view and use a planned count for the unfiltered task-dashboard total to keep portfolio and dashboard reads scalable.
- Update generated platform applications to use the compatible BrightWeb request-performance release set.

## 0.22.1

### Patch Changes

- Drop and recreate the notification-items function when upgrading its table return shape so generated database migrations apply cleanly.

## 0.22.0

### Minor Changes

- a9508ef: Add the shared activity-notification inbox, authenticated notification handlers,
  and default shell bell wiring for scaffolded platform applications.
- Add an authenticated Supabase Realtime activity stream with MQ-compatible notification and refresh coverage across the notification inbox, CRM, Admin, Dashboard, Projects portfolio/detail/board/account views, and project activity.

  Publish `app_activity_events` with domain-aware RLS, retain removed/deleted project audiences without broadening the canonical project ACL, and emit missing Admin role-change events so every supported mutation invalidates the matching live surfaces.

- 3d52715: Redesign the shared invitation and recovery journeys for a more structured professional-services portal experience.

  Add reusable, localizable password-strength APIs; responsive auth layouts and state primitives; distinct invitation loading, success, invalid, expired, accepted, revoked, and acceptance-error states; and invalid recovery-link handling.

  Add kind-aware authenticated invitation acceptance, including admin-role invitations, and scaffold the required dependency for new BrightWeb applications.

  Improve admin invitation creation and management with visible form guidance, inline delivery feedback, retryable loading errors, responsive mobile cards, expiry cues, and confirmed revocation.

  Upgrade the default admin invitation email with a robust responsive layout, role context, expiry information, and a plain-text fallback.

- Add reusable, responsive module top-bar composition with registry-gated CRM,
  Projects, and Admin controls, full CRM sorting parity, mobile access to route
  actions and notifications, and actor-aware notification inbox details.

  Generate the same route-driven toolbar integration for new and updated apps,
  without putting module behavior in application shell layouts.

## 0.20.0

### Minor Changes

- abe0722: Scaffolded apps now render only the selected modules' toolbar controls plus the notifications AlertsMenu in the shell header, matching the platform preview without importing uninstalled modules. Module add, remove, and update operations keep that generated toolbar wiring synchronized. BREAKING for the CLI: `bw admin create --force` has been removed — the bootstrap RPC is replaced with a two-argument signature that always refuses once an administrator exists; add further administrators through the in-app role controls.

### Patch Changes

- 90c9bf0: Converge theme state on one BrightWeb provider, default new apps to the system theme, improve packaged auth geometry and accessibility, make pnpm plus keepalive setup reproducible in generated apps, and bound Marketing audience processing.
- c2bd394: Keep scaffold hashes synchronized after adding or removing modules so a subsequent doctor run sees the generated app as healthy.
- cc1af39: Process persisted Resend events and all derived recipient, suppression, and subscription mutations in one retry-safe database transaction.
- ed96652: Reject unsafe manifest-controlled filesystem paths before add, remove, update, scaffold, diff, doctor, or upgrade operations can access files.

## 0.19.0

### Minor Changes

- 1830b1e: Add the first-administrator bootstrap command, transactional profile and role setup, Supabase-aware Vercel region scaffolding, and deployed function-region diagnostics.

## 0.18.6

### Patch Changes

- 3364b17: Give aggregate Projects and Tasks dashboard handlers context-free route signatures, and typecheck an all-modules generated Platform fixture in the scaffold contract gate.

## 0.18.5

### Patch Changes

- 5c4cd96: Wire scaffolded dashboards to authenticated module-owned Projects, CRM, and Tasks data producers, preserve independent section failures, and enforce registration-to-endpoint parity in tests.

## 0.18.4

### Patch Changes

- a3cc06d: Render registered primary toolbar actions even when no title is supplied, wire scaffolded shell action dispatch and active navigation titles, add the missing admin invitation routes, and guard template/preview shell prop parity.

## 0.18.3

### Patch Changes

- c8070f6: Expose the configured admin destination in the mobile shell, return a real 404
  from legacy invite-only signup mounts, and stop scaffolding the unavailable
  signup route in new invite-only apps.

## 0.18.2

### Patch Changes

- 965edd4: Make Projects page navigation serializable across React Server/Client boundaries and update generated Projects routes to pass URL patterns.

  Direct `ProjectsPage`, `ProjectDetailPage`, and `ProjectTasksPage` consumers must rename the `detailHref`, `boardHref`, and optional `organizationHref` navigation callbacks to `detailHrefPattern`, `boardHrefPattern`, and optional `organizationHrefPattern` strings.

## 0.18.1

### Patch Changes

- e02eaad: Handle expired recovery errors and implicit recovery sessions from Supabase URL fragments before allowing password updates.

  Render every resolved module navigation group in the mobile navigation and wire generated and preview apps to provide them. `MobileNav` callers must now pass the resolved groups through the new required `navGroups` prop.

## 0.18.0

### Minor Changes

- 44a415e: Render every module-provided navigation group in the desktop sidebar, in registration order. Modules that own their own group, including Marketing, now appear in scaffolded apps instead of only the hardcoded CRM group being reachable.

  The `DesktopSidebar` direct-call API is updated from CRM-specific props to `navGroups`, `isNavGroupExpanded`, `isNavGroupActive`, and `onToggleNavGroup`.

## 0.17.0

### Minor Changes

- b4d4d96: Scaffold Portuguese project routes by default.

  Portuguese is the ratified default locale and `module-projects` already
  defaults to `/projetos`, but the template emitted the English preview variant:
  `/projects/[id]/{board,tasks}` wired to `projectsPreviewModuleRegistration`.
  Any pt-PT client had to rename the routes and swap the registration by hand —
  in `config/shell.ts` and `config/modules.ts`, both of which
  `create-bw-app update` regenerates, so the customization was lost on update.

  Routes are now `/projetos/[projectId]/{quadro,tarefas}` with
  `projectsModuleRegistration`, matching the package default and the toolbar
  route matchers it already ships (which look for `/tarefas` and `/quadro`).

  BREAKING for existing scaffolded apps: an app on the old English routes should
  either keep them — `createProjectsModuleRegistration("/projects")` still
  accepts a custom base href — or rename its route folders to match. Nothing in
  the packages changed; this only affects newly scaffolded apps.

## 0.16.0

### Minor Changes

- 26fde70: Move shell brand marks into `config/brand.ts` so rebranding survives updates.

  The logo paths, home href and aria-label were generated into `config/shell.ts`,
  which `create-bw-app update` regenerates — so any app that swapped in client
  artwork had it reverted to the scaffold defaults on the next update. They now
  live in `config/brand.ts` as `starterShellBrand`, which is written once at
  scaffold time and never regenerated, and `shell.ts` just references it.

  This is the same class of problem as `additionalShellModules`: a file the CLI
  owns was the only place to put app-owned values.

  The Ferramentas section's `collapsedHref` now also prefers the first
  app-owned nav entry before falling back to the first module route, so an app
  with its own tools surface gets a sensible collapsed target.

## 0.15.0

### Minor Changes

- 10ae6b6: Close the scaffold gaps found during CLI adoption.

  **theme** — the 14 `portal-*` typography utilities moved from
  `themes/mq-aliases.css` into `src/typography.css`. 21 source files across
  app-shell, module-admin, module-crm, module-projects and module-marketing use
  those classes, but they were only defined in a client theme file, so any app not
  importing the MQ aliases rendered packaged components with undefined
  typography. A client theme must never be load-bearing for package components.
  The hygiene guard now scans the base sheet and forbids redefining them in
  mq-aliases.

  **infra** — new `handleKeepaliveGetRequest`. Free-tier Supabase projects pause
  after ~7 days of inactivity; every scaffold now ships `/api/cron/keepalive` for
  a scheduler to call with `Authorization: Bearer $SUPABASE_KEEPALIVE_SECRET`.
  It runs a real count query, because an HTTP request that never reaches Postgres
  does not reset the inactivity timer.

  **module-projects** — new `ClientAccountPage` and `ClientProjectDetailRoute`.
  The client lens already shipped, but the template never mounted it, so every
  scaffolded app silently lacked `/account/projetos` and the account page had no
  projects section. These compose the pieces so app routes stay thin re-exports.

  **core-auth** — `AuthBrandConfig.splitHeadline` and `splitDescription` widen
  from `string` to `ReactNode`, so a brand can emphasise a word inside the auth
  headline.

  **create-bw-app** — `config/shell.overrides.ts` now exports
  `additionalShellModules`, and the generated `config/shell.ts` spreads it.
  `applyShellRegistrationOverrides` can only transform registrations that already
  exist, so an app-owned surface previously had nowhere to live except
  `config/shell.ts` — which `create-bw-app update` overwrites. Also mounts the
  client account routes when Projects is enabled, and ships the keepalive route.

## 0.14.1

### Patch Changes

- 41fa7ee: Add organization and invitation mounts to generated platform apps and make magic-link login an explicit opt-in.

## 0.14.0

### Minor Changes

- 0dd5212: Bring platform scaffolds to full package parity with an authenticated shell, auth/account/dashboard mounts, complete Projects routes, selectable Marketing, module-resolved database stacks, caret runtime ranges, and duplicate-runtime doctor checks.

## 0.13.3

### Patch Changes

- ba77169: Normalize Next.js as a library peer dependency, add the marketing scaffold manifest, and keep the core scaffold migration set aligned.

## 0.13.2

### Patch Changes

- b0362c3: Fix static public Supabase environment inlining and align generated application
  templates with the platform CSS, font, React, Geist, migration, and runtime
  dependency contracts.

## 0.13.1

### Patch Changes

- e4afe0e: Port the complete CRM dashboard and operational report into the module package, with Portuguese dictionary defaults, reusable organization and timeline browsers, bulk actions, report data helpers, and thin starter routes for `/crm` and `/crm/report`.

## 0.13.0

### Minor Changes

- a461564: Keep generated apps thin by removing demo pages, local feature components, and helper libraries; mount CRM and Admin package surfaces directly, expose the package-owned `AdminUsersPage`, and omit a Projects route until the package ships default UI.

### Patch Changes

- 046192f: Generate module-aware Tailwind source directives and use the shared BrightWeb theme tokens in platform starters.

## 0.12.0

### Minor Changes

- 9cf3d8d: Add per-file scaffold intent, the `bw scaffold` command, and intent-aware doctor, adoption, upgrade, and removal behavior.

## 0.11.0

### Minor Changes

- df5a3bd: Add `bw adopt`, `bw diff`, and `bw remove` for safely bringing legacy apps under the manifest contract, inspecting scaffold drift, and removing module package wiring without touching migration history.
- 31d7611: Add the complete CRM contact write path, SQL-backed single and bulk funnel status transitions, staff-only HTTP handlers, the status-changed event contract, and scaffolded POST/PATCH routes.
- 2bb53ad: Ship the package-owned default CRM dashboard, focused CRM UI surfaces, domain tokens, route-backed client, and a ready-to-render `/crm` scaffold route.
- e7a7b89: Extract organizations, membership, invitations, and shared helpers into the organizations foundation module. Preserve the CRM organization-list alias and make CRM and Projects auto-resolve Organizations without forcing Projects to install CRM.
- 798e75f: Generate managed shell wiring with a preserved `config/shell.overrides.ts` customization seam.
- 2bd1d84: Add the `bw` app lifecycle CLI, machine-readable app manifests, module installation, migration-aware upgrades, and app health checks.

### Patch Changes

- 741ffec: Align generated app dependency defaults with the current BrightWeb compatibility set.
- 2191b72: Replace the legacy green starter mark in generated platform brand assets with a BrightWeb-owned BW mark.
- 3c0d84b: Keep database ordering implementations in sync, load core compatibility from the shared catalog, include the shell override in agent context, and load CRM tokens in the playground route.
- f8b2157: Remove the CRM package's unused theme build dependency, trim unused theme CSS subpath exports while preserving the app-level CSS runtime contract, and retire the redundant CRM playground alias from new app scaffolds.
- 090bc48: Update generated app dependency defaults so scaffolded platform and site apps install the Lucide 1.x peer required by `@brightweblabs/ui` 1.0.

## 0.10.1

### Patch Changes

- fd505a0: Improve portal read performance by using planned display counts for CRM and project dashboards/lists, replacing CRM status row aggregation with head-only count queries, and adding read-path indexes to CRM and Projects module migrations.

## 0.10.0

### Minor Changes

- 7a2c7b2: Promote `@brightweblabs/infra/server` as the canonical app-owned Resend transport by adding stable webhook signature verification and retaining typed Resend errors.

  Update `create-bw-app` platform scaffolds to:

  - generate expanded Resend/marketing environment keys
  - include a local `lib/email/resend-base.ts` adapter that re-exports from `@brightweblabs/infra/server`
  - scope Resend readiness checks to admin-enabled stacks and require sender/webhook coverage instead of only `RESEND_API_KEY`

## 0.9.9

### Patch Changes

- 097992c: Align the published BrightWeb package line for platform scaffolds and move Supabase env validation to lazy runtime factories in infra.

## 0.9.8

### Patch Changes

- Refresh the published BrightWeb package defaults so newly scaffolded platform apps start from the current `core-auth`, `infra`, and `module-projects` release line instead of stale fallback versions.

## 0.9.7

### Patch Changes

- d847928: Ship the selected platform Supabase migration baseline in published `create-bw-app` scaffolds, including the module registry, generated client stack metadata, the modular shared SQL sources, and a Supabase CLI-ready `supabase/migrations` output.

## 0.9.6

### Patch Changes

- e319fc0: Ship the selected platform Supabase migration baseline in published `create-bw-app` scaffolds, including the module registry, resolved shared SQL migrations, and generated client stack metadata.

## 0.9.5

### Patch Changes

- b6cb74a: Resolve published `@brightweblabs/*` update targets from npm at update time.

  `create-bw-app update` now looks up installed BrightWeb package versions from the npm registry when it runs in published mode, instead of relying only on the CLI's baked-in version map. Published updates now fail fast when registry resolution fails, with an explicit `--allow-stale-fallback` escape hatch for intentionally using the baked-in fallback versions.

## 0.9.4

### Patch Changes

- 0d9aa83: Improve the platform starter structure and CRM route scaffolding.

  `create-bw-app` now scaffolds a top-level `components/` folder for app-owned starter UI, updates the generated AI handoff docs and app context to point agents at that layer, and moves the preview and auth playground components out of route folders.

  The CRM starter routes also now share a reusable lazy-loaded module route handler helper instead of repeating the same dynamic import wrapper in each route file.

## 0.9.3

### Patch Changes

- de3f14a: Align published Brightweb dependency defaults with the current package versions so newly scaffolded platform apps do not install stale package releases that are missing supported subpath exports such as `@brightweblabs/core-auth/shared`.

## 0.9.2

### Patch Changes

- aeba8d3: Add AI handoff files to generated apps, including `AGENTS.md`, `docs/ai/README.md`, `docs/ai/examples.md`, and `docs/ai/app-context.json`.

  Platform and site starters now get different `app-context.json` shapes so agents receive template-specific guidance instead of one generic schema. The updater also keeps the generated app context file in sync for existing apps.

## 0.9.1

### Patch Changes

- 5a4d6bf: Add a `create-bw-app update` subcommand that updates installed `@brightweblabs/*` packages in an existing app, re-syncs managed BrightWeb config files, reports starter-file drift, and optionally refreshes starter routes or runs install.

## 0.9.0

### Minor Changes

- 2adbe49: Expand the CRM package from a starter dashboard helper into a broader stable base contract with reusable CRM list and stats helpers, package-owned GET handlers, mounted CRM starter routes, structured base-contract manifests, and updated docs for the new supported CRM surfaces.

### Patch Changes

- d1fe3af: Generate `.env.local` for platform starters instead of `.env.example`, move generated brand and module state into `config/brand.ts` and `config/modules.ts`, and update the scaffold docs to match the new config ownership model.

## 0.8.0

### Minor Changes

- 7527b84: Stop generating `.env.local` in platform app scaffolds and keep `.env.example` as the single generated environment template. Update the generated starter copy and docs to instruct developers to copy `.env.example` to `.env.local` when they need local credentials or overrides.
- 7527b84: Refresh the Brightweb database scaffold to use a clean v1 module baseline instead of carrying legacy transitional migration history. Remove client-specific database references from the generated platform surfaces and align the repo docs with Brightweb-owned forward migration history.

## 0.7.0

### Minor Changes

- a94eabd: Updated to generate proper DB schema/migrations in the proper folders.

## 0.6.0

### Minor Changes

- 4053ddd: Refresh the generated starters to the current Next.js baseline, align starter design tokens across the site and platform templates, and add Tailwind CSS support to the platform starter.

## 0.5.0

### Minor Changes

- 6923aeb: Update latest Next release.

## 0.4.0

### Minor Changes

- dd6fddd: Refactor package boundaries across the workspace and align the preview sandbox setup.

  - add explicit `@brightweblabs/core-auth/shared` exports and remove the root `core-auth` barrel in favor of canonical `shared`, `client`, and `server` entrypoints
  - add UI subpath exports and update first-party consumers to import directly from those package entrypoints
  - simplify app-shell navigation primitives and refresh the platform preview sandbox copy to reflect its internal sandbox role
  - update `create-bw-app` templates and generator metadata to match the new preview app and package import surfaces

## 0.3.0

### Minor Changes

- 27d13af: Rename the public CLI package from `create-brightweblabs` to `create-bw-app` and update the executable, docs, and local wrapper references.

## 0.2.0

### Minor Changes

- 18dc438: Add the publishable `create-bw-app` CLI package for scaffolding new BrightWeb client apps.
