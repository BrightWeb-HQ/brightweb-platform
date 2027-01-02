# @brightweblabs/module-projects

## 0.21.3

### Patch Changes

- 578769d: Refresh less often while live activity keeps arriving. The first event still refreshes as quickly as before. During a steady stream, refreshes are spaced by how long the last one took, between half a second and two seconds apart, and one always follows the last event. The CRM dashboard, the project page and the project activity card also wait for a live refresh in flight instead of starting another, so slow responses reach the screen during a burst. While the browser tab is hidden or offline, live refreshes wait and run once when the tab is visible and online again. Refreshes after saving, searching or filtering stay immediate.
- 735cfd5: Open projects and finish task and milestone saves faster in apps with a long project history. A new Projects migration adds an index and a `get_project_activity` function, so a project's activity is found without permission-checking every project event in the app. Who can see an event does not change. The package keeps working before the migration is applied: it falls back to the previous queries.
- 2a41d85: Retry the exact page that failed to load in project activity while keeping earlier entries in view. Closing the activity sheet or switching projects clears the error and prevents late responses from changing the new list.
- d71681d: Load the project dashboard once instead of twice when a project is saved, and stop reloading a list nobody reads when a task is changed or deleted or a milestone is created, changed or deleted. Responses are unchanged.
- 700f220: Keep the project task board responsive on large projects. Typing in the task form or the blocked reason no longer re-renders every card on the board, and dragging across columns only updates the columns.
- dba247f: Build and test against Next.js 16.4.5, which contains the current Next.js security fixes. This changes a development dependency only: runtime dependencies and the supported `next` peer range (`^16.0.0`) stay the same. New apps start on the matching package versions.
- Updated dependencies [262aa2f]
- Updated dependencies [578769d]
- Updated dependencies [e4b26d4]
- Updated dependencies [9d293b2]
- Updated dependencies [2a41d85]
- Updated dependencies [dba247f]
  - @brightweblabs/app-shell@0.17.0
  - @brightweblabs/infra@0.7.2
  - @brightweblabs/core-auth@0.12.5
  - @brightweblabs/module-orgs@0.8.1

## 0.21.2

### Patch Changes

- Updated dependencies [503bfa7]
  - @brightweblabs/module-orgs@0.8.0

## 0.21.1

### Patch Changes

- 6e16f1b: Keep Portuguese day and month labels numeric in Projects and the CRM contacts table across runtime locale updates.
- e220c5b: Update package repository URLs to `BrightWeb-HQ/brightweb-platform` after the GitHub owner transfer.
- 6e16f1b: Let organization members mark tasks ready for staff review with or without a written answer. Clarify the client readiness state and include a forward database migration that preserves submission history and staff acceptance.

  Align member task rails with the shared task sections and fixed action footer, preserve authorized staff data during refresh to prevent flashing, and show recipient filters only for mixed task lists.

  Allow project managers to permanently delete member tasks through a confirmed, revision-checked workflow that removes submissions and review history and supports safe retries.

  Simplify member task rails into task, assignment and planning; move access and visibility actions into secondary disclosures and use plain visibility wording.

- 544eaa1: Include the MIT license and applicable upstream notices in published packages. New apps receive BRIGHTWEB-NOTICES.md. Updates to apps with a BrightWeb manifest add missing notices and preserve existing local notices.
- 17fbd84: Use neutral examples in public release notes, fixtures and project interface copy. Existing package exports remain available.
- 6e16f1b: Load the tasks dashboard with one database call instead of 22. A new forward Projects migration adds `get_tasks_dashboard`, an invoker-rights function, so row-level security, profile scoping, sorting, paging limits and counts stay the same. Databases that have not applied the migration yet keep using the previous queries until they do.
- Updated dependencies [e220c5b]
- Updated dependencies [9991b23]
- Updated dependencies [544eaa1]
- Updated dependencies [17fbd84]
- Updated dependencies [9991b23]
  - @brightweblabs/app-shell@0.16.6
  - @brightweblabs/core-auth@0.12.4
  - @brightweblabs/infra@0.7.1
  - @brightweblabs/module-orgs@0.7.7
  - @brightweblabs/theme@0.8.5
  - @brightweblabs/ui@1.5.8

## 0.21.0

### Minor Changes

- d5ea645: Unify internal and member tasks in the project task panel and creation form. Select the task recipient before its responsible person, filter tasks by recipient, and show member publication and review status while preserving existing authorization and explicit draft/publish workflows.

## 0.20.1

### Patch Changes

- fabd657: Clarify copy for CRM records, organisation membership, internal project teams, project sharing and invitation acceptance. Explain queued member additions, immediate versus invited access, future-member project sharing and separately saved organisations. Show the selected invitation scope and distinguish portal profiles from organisation roles without changing permissions, defaults or invitation delivery behaviour.
- fabd657: Use neutral member-facing copy for sign-in, unfinished milestones and projects without shared milestones. Localize the member project search clear action through an optional label while preserving the shared component's default. Permissions, actions, milestone selection and invitation behaviour are unchanged.
- fabd657: Use member terminology for portal accounts and organisation access while retaining CRM contacts and organisations. Make project access and team management actions visible, highlight selected members, and show member identities to existing access managers without changing permissions or role identifiers.
- Updated dependencies [fabd657]
- Updated dependencies [fabd657]
- Updated dependencies [fabd657]
  - @brightweblabs/module-orgs@0.7.6
  - @brightweblabs/core-auth@0.12.3
  - @brightweblabs/ui@1.5.7
  - @brightweblabs/app-shell@0.16.5

## 0.20.0

### Minor Changes

- 75841f5: Add deliberately authored client tasks within each project's existing organization audience. Draft publication, current-role task capabilities, versioned client submissions and exact-version staff return/accept preserve private internal work and existing project, milestone and member management permissions. Forward SQL keeps legacy tasks internal, retains the same-project milestone invariant and revokes stale selected task grants.

### Patch Changes

- 75841f5: Refuse client-task migration atomically when any API role is a direct or indirect member of an existing task executor, including SET-only role chains. Existing task data, guards and permissions remain unchanged on refusal; removing the unsafe role grant allows the migration to retry normally.
- Updated dependencies [75841f5]
  - @brightweblabs/module-orgs@0.7.5

## 0.19.4

### Patch Changes

- Updated dependencies [a7dbad1]
  - @brightweblabs/app-shell@0.16.4
  - @brightweblabs/module-orgs@0.7.4

## 0.19.3

### Patch Changes

- e75c7bb: Preserve newer campaign and workflow drafts when detail or save requests complete, serialize editor commands, and detach pending editor work when the client changes. Reload dashboard sections after a client replacement and reject old requests. Deduplicate pending notification dismissals so repeated callbacks do not send duplicate mutations. Keep clipboard feedback tied to the Social Media text actually copied. Remove unused private UI imports and bindings while retaining public props.
- e75c7bb: Use one Projects listing/statistics implementation for public and HTTP consumers, including dashboard attention filters and compatibility recovery. Share task draft validation and calendar-date conversion between creation surfaces, and remove unused private action wrappers. Read CRM report rows in bounded pages so API response caps cannot silently truncate reports. Remove unused shell styling dependencies.

  Project task and milestone collections now page through API caps, reject incomplete or changing reads, and fail explicitly above 10,000 rows. Detail task statistics use the shared aggregate reader.

- e75c7bb: Preserve reopened task drafts across pending saves, deduplicate task submissions, and isolate task completions by editor, project, and client. Clear notification feed state on endpoint changes and reject dismissals of stale feed items.
- Updated dependencies [e75c7bb]
- Updated dependencies [e75c7bb]
- Updated dependencies [e75c7bb]
- Updated dependencies [e75c7bb]
- Updated dependencies [e75c7bb]
- Updated dependencies [e75c7bb]
  - @brightweblabs/module-orgs@0.7.3
  - @brightweblabs/app-shell@0.16.3
  - @brightweblabs/ui@1.5.6
  - @brightweblabs/core-auth@0.12.2

## 0.19.2

### Patch Changes

- ebdc5fc: Establish the same theme, base, components, utilities cascade order before every shared layered stylesheet and starter reset entry point. Independently emitted production CSS chunks can now load in any order without allowing the reset to erase authentication padding, heading typography, or calendar spacing. Existing component layers and client customization remain intact.
- Updated dependencies [ebdc5fc]
  - @brightweblabs/theme@0.8.4
  - @brightweblabs/core-auth@0.12.1
  - @brightweblabs/app-shell@0.16.2
  - @brightweblabs/ui@1.5.5
  - @brightweblabs/module-orgs@0.7.2

## 0.19.1

### Patch Changes

- 80915d3: Route dashboard project attention links through each consumer app's registered projects base path.
- Updated dependencies [80915d3]
  - @brightweblabs/app-shell@0.16.1
  - @brightweblabs/module-orgs@0.7.1

## 0.19.0

### Minor Changes

- b4a578d: Centralize organization member outcomes, CRM profile linkage, resend support, zero-admin access management, project route orchestration, and exact package and migration provenance checks in the shared BrightWeb packages.

### Patch Changes

- Updated dependencies [b4a578d]
  - @brightweblabs/module-orgs@0.7.0

## 0.18.5

### Patch Changes

- de3c907: Align project people and access management across the UI, API, and database boundary: limit project creation and permanent deletion to global administrators; allow projects to start without a manager; give project managers operational control; let collaborators update only the state of their own assigned tasks; keep observers read-only; restrict task assignees to active managers and collaborators; block unsafe team removal while open work is assigned; expose eligible staff identities safely; and simplify client access to the project organization.

## 0.18.4

### Patch Changes

- a9af003: Make project date, overdue, and elapsed-time UI deterministic across server rendering and browser hydration.

## 0.18.3

### Patch Changes

- 2f36882: Render project dates and activity timestamps in the Lisbon timezone so server and browser output stays identical during hydration.

## 0.18.2

### Patch Changes

- Updated dependencies [6d04f3f]
  - @brightweblabs/core-auth@0.12.0
  - @brightweblabs/module-orgs@0.6.3

## 0.18.1

### Patch Changes

- 234e640: Disambiguate project organization embeds after client audience relationships are installed.

## 0.18.0

### Minor Changes

- 456e836: Add atomic project setup with participating organizations, internal teams, and explicit organization or selected-client access; introduce narrow client-safe project APIs, client-facing content fields, paused lifecycle support, client-visible metas, and staff-only internal project boundaries. Client-visible metas are now the single source of truth for current and upcoming work, with bounded previews shipped at the non-destructive compatibility boundary before the separate free-text client-next-steps field is removed. Role changes now surface project reassignment requirements cleanly. Add module-scoped migration cutoffs and hold marked destructive migrations during ordinary `bw upgrade`; cleanup now requires the explicit `--include-destructive-migrations` opt-in after the fail-closed enforcement boundary is deployed.

### Patch Changes

- a8c1e01: Share the branded light cover-header composition across client account and project surfaces.
- Updated dependencies [ba31576]
- Updated dependencies [456e836]
- Updated dependencies [a8c1e01]
- Updated dependencies [88aa2b8]
  - @brightweblabs/app-shell@0.16.0
  - @brightweblabs/core-auth@0.11.0
  - @brightweblabs/theme@0.8.3
  - @brightweblabs/ui@1.5.4
  - @brightweblabs/module-orgs@0.6.2

## 0.17.10

### Patch Changes

- Updated dependencies [7e53c23]
  - @brightweblabs/core-auth@0.10.11
  - @brightweblabs/ui@1.5.3
  - @brightweblabs/module-orgs@0.6.1
  - @brightweblabs/app-shell@0.15.9

## 0.17.9

### Patch Changes

- Updated dependencies [9063aaa]
  - @brightweblabs/module-orgs@0.6.0
  - @brightweblabs/core-auth@0.10.10
  - @brightweblabs/ui@1.5.2
  - @brightweblabs/app-shell@0.15.8

## 0.17.8

### Patch Changes

- Updated dependencies [973f7e1]
  - @brightweblabs/app-shell@0.15.7
  - @brightweblabs/module-orgs@0.5.7

## 0.17.7

### Patch Changes

- Updated dependencies [612fe63]
  - @brightweblabs/app-shell@0.15.6
  - @brightweblabs/module-orgs@0.5.6

## 0.17.6

### Patch Changes

- Updated dependencies [60232ce]
  - @brightweblabs/app-shell@0.15.5
  - @brightweblabs/theme@0.8.2
  - @brightweblabs/module-orgs@0.5.5
  - @brightweblabs/ui@1.5.1
  - @brightweblabs/core-auth@0.10.9

## 0.17.5

### Patch Changes

- d6795af: Restructure the projects dashboard into a responsive attention-list and sticky portfolio-health layout, with complete seven-day milestone data for the new timeline.
- Updated dependencies [d6795af]
  - @brightweblabs/app-shell@0.15.4
  - @brightweblabs/module-orgs@0.5.4

## 0.17.4

### Patch Changes

- Updated dependencies [95a44ed]
  - @brightweblabs/app-shell@0.15.3
  - @brightweblabs/module-orgs@0.5.3

## 0.17.3

### Patch Changes

- fb3bb21: Add a URL-based dashboard quick action that opens the new-project form from the Projects tab, including direct and new-tab navigation.
- Updated dependencies [fb3bb21]
  - @brightweblabs/app-shell@0.15.2
  - @brightweblabs/module-orgs@0.5.2

## 0.17.2

### Patch Changes

- ce90992: Keep newly created organizations selected when returning to project creation, and reset the complete project draft whenever its parent creation sheet closes.
- Updated dependencies [ce90992]
  - @brightweblabs/app-shell@0.15.1
  - @brightweblabs/module-orgs@0.5.1

## 0.17.1

### Patch Changes

- 32124e6: Keep newly created organizations selected when returning to project creation, and reset the complete project draft whenever its parent creation sheet closes.

## 0.17.0

### Minor Changes

- 94e10d3: Use one shared organization-creation sheet in CRM and Projects, including optional member invitations. Contact and project drafts now resume with the newly created organization selected, and both use the same compact, accessible plus button.

### Patch Changes

- 94e10d3: Make project health, attention counts, ownership gaps, deadlines, and empty milestones tell one consistent and accessible dashboard story.
- Updated dependencies [94e10d3]
- Updated dependencies [94e10d3]
- Updated dependencies [94e10d3]
- Updated dependencies [94e10d3]
  - @brightweblabs/app-shell@0.15.0
  - @brightweblabs/module-orgs@0.5.0

## 0.16.5

### Patch Changes

- cc7d41c: Standardize application surfaces on a single polymorphic Card recipe with explicit visual, density, and motion variants. Migrate dashboard and module cards to the shared foundation, preserve native link behavior for interactive project cards, and make dashboard project-card styling independent of route-level stylesheet loading.
- Updated dependencies [cc7d41c]
  - @brightweblabs/ui@1.5.0
  - @brightweblabs/theme@0.8.1
  - @brightweblabs/app-shell@0.14.4
  - @brightweblabs/core-auth@0.10.8

## 0.16.4

### Patch Changes

- 1de7902: Remove the remaining presentational uppercase and expanded letter spacing from shared project references, attention ranks, menu shortcuts, and avatars. Structured values keep their source casing without CSS forcing it.
- Updated dependencies [1de7902]
  - @brightweblabs/ui@1.4.11
  - @brightweblabs/app-shell@0.14.3
  - @brightweblabs/core-auth@0.10.7

## 0.16.3

### Patch Changes

- ac5871e: Align the Projects dashboard with the approved card language by normalizing legacy all-caps organization names for display, reducing attention-card due-date typography by one token step, and reusing Overview's Próximas metas panel in the Projects view.
- ef36f3d: Replace the oversized, uppercase, widely tracked label treatment with compact sentence-case typography across shared portal surfaces. Keep monospace and uppercase styling only for structured data such as project codes and initials.
- Updated dependencies [ac5871e]
- Updated dependencies [ef36f3d]
  - @brightweblabs/app-shell@0.14.2
  - @brightweblabs/theme@0.8.0
  - @brightweblabs/core-auth@0.10.6
  - @brightweblabs/ui@1.4.10

## 0.16.2

### Patch Changes

- 9fc9ee5: Bring dashboard project-attention rows into parity with the approved prototype using reusable design-system recipes, natural-case metadata, richer context, and intentional responsive behavior.
- Updated dependencies [db5a6ab]
- Updated dependencies [9fc9ee5]
  - @brightweblabs/ui@1.4.9
  - @brightweblabs/app-shell@0.14.1
  - @brightweblabs/core-auth@0.10.5

## 0.16.1

### Patch Changes

- 5455af7: Align dashboard attention cards with the canonical project-card typography and pill patterns, keep status and attention tags together when space permits, and distinguish unassigned attention from the empty owner value.
- b083ca3: Mount the shared Sonner toaster from every app shell by default, with an escape hatch for custom or disabled toast regions. Remove duplicate route-scoped toaster mounts from generated apps, localize project clipboard feedback, use warning severity for partial admin role changes, add context-specific marketing validation messages, and read Project UI failures only from the public error envelope.
- Updated dependencies [b083ca3]
  - @brightweblabs/app-shell@0.14.0

## 0.16.0

### Minor Changes

- b065163: Add a project portfolio briefing to the dashboard with ranked attention projects, real upcoming project metas, healthy and loading states, and project-card interaction affordances shared with the Projects module.

### Patch Changes

- Updated dependencies [fa591ab]
- Updated dependencies [b065163]
  - @brightweblabs/ui@1.4.8
  - @brightweblabs/app-shell@0.13.0
  - @brightweblabs/core-auth@0.10.4

## 0.15.0

### Minor Changes

- 69eb6d5: Replace the clipped dashboard task preview with a responsive attention queue that ranks blocked, overdue, due-today, and due-soon work by priority and deadline. Add honest task totals, paginated full-task loading beyond 100 items, and a Projects-owned canonical dashboard task row. Update generated dashboard clients to request subsequent task pages.

### Patch Changes

- Updated dependencies [69eb6d5]
  - @brightweblabs/app-shell@0.12.0

## 0.14.5

### Patch Changes

- 8cdfd0b: Refine the project hero into a balanced metadata rail with a connected start-to-end timeline.

## 0.14.4

### Patch Changes

- 5245250: Show selected project start and end dates in the project detail hero while omitting unselected dates.

## 0.14.3

### Patch Changes

- da843d7: Use “meta” consistently across the Portuguese dashboard and project interfaces while preserving milestone API compatibility.
- Updated dependencies [da843d7]
  - @brightweblabs/app-shell@0.11.5

## 0.14.2

### Patch Changes

- Updated dependencies [4ba15c1]
  - @brightweblabs/app-shell@0.11.4

## 0.14.1

### Patch Changes

- 98c0a17: Localize every project calendar control for Portuguese users.

## 0.14.0

### Minor Changes

- 5b75161: Add optional task and project start dates with date-range validation, introduce an accessible BrightWeb selector with a fully styled popup across all package UI dropdowns, and organize task, CRM contact, CRM organization, and project creation sheets into consistent semantic sections.

### Patch Changes

- Updated dependencies [5b75161]
- Updated dependencies [5b75161]
  - @brightweblabs/app-shell@0.11.3
  - @brightweblabs/ui@1.4.7
  - @brightweblabs/core-auth@0.10.3

## 0.13.3

### Patch Changes

- 29ae3b0: Preserve semantic button foregrounds when canonical typography classes are merged, pair brand button fills with a dedicated brand foreground token, and migrate the project danger zone from hardcoded Rose colors to shared semantic danger tokens.
- Updated dependencies [29ae3b0]
  - @brightweblabs/theme@0.7.4
  - @brightweblabs/ui@1.4.6
  - @brightweblabs/app-shell@0.11.2
  - @brightweblabs/core-auth@0.10.2

## 0.13.2

### Patch Changes

- ce3a271: Make project detail collections use natural three-item previews with truthful counts, viewer-accessible full sheets, one-row loading states, and paginated server-provided activity data.

## 0.13.1

### Patch Changes

- 05e0902: Standardize platform actions on the flat Projects button treatment and migrate shell and module toolbars to the shared Button primitive.
- 05e0902: Add semantic KPI and structured-data typography roles, then align headings,
  labels, metadata, controls, and numeric values with their intended shared roles.
- Updated dependencies [05e0902]
- Updated dependencies [05e0902]
  - @brightweblabs/ui@1.4.5
  - @brightweblabs/app-shell@0.11.1
  - @brightweblabs/core-auth@0.10.1
  - @brightweblabs/theme@0.7.3

## 0.13.0

### Minor Changes

- 9518642: Add lifecycle-safe deletion UI and APIs for projects, organizations, CRM records, marketing resources, recipients, invitations, and per-user notification dismissal. Generated applications now include the required routes, permission wiring, and database migration.

### Patch Changes

- Updated dependencies [9518642]
  - @brightweblabs/app-shell@0.11.0
  - @brightweblabs/core-auth@0.10.0

## 0.12.5

### Patch Changes

- 360f518: Remove the elevated shadow from primary header toolbar actions so application navigation bars use a flat, consistent surface.
- Updated dependencies [360f518]
  - @brightweblabs/app-shell@0.10.3
  - @brightweblabs/theme@0.7.2
  - @brightweblabs/ui@1.4.4
  - @brightweblabs/core-auth@0.9.5

## 0.12.4

### Patch Changes

- 9547657: Show the pointer cursor consistently for enabled shared buttons and module toolbar controls.
- Updated dependencies [9547657]
  - @brightweblabs/ui@1.4.3
  - @brightweblabs/app-shell@0.10.2
  - @brightweblabs/core-auth@0.9.4

## 0.12.3

### Patch Changes

- Mount project-board toolbar controls in generated apps and gate milestone and task actions on authoritative page readiness.

## 0.12.2

### Patch Changes

- Updated dependencies
  - @brightweblabs/ui@1.4.2
  - @brightweblabs/app-shell@0.10.1
  - @brightweblabs/core-auth@0.9.3

## 0.12.1

### Patch Changes

- Fall back to RLS-scoped task aggregation when the optional project task statistics view has not been migrated yet, keeping upgraded applications functional during a forward-only database rollout.

## 0.12.0

### Minor Changes

- Standardize faster cancellable, observable latest-request behavior across collection surfaces; add authoritative CRM organization and joined timeline search plus aggregate dashboard metrics; add paginated Marketing search, filters, create actions, toolbar registration, and lazy analytics loading; preserve useful rows while requests refresh; and scaffold database indexes for contains-search and common filters.

### Patch Changes

- Keep the create-project organization selector in a loading or unavailable state until the organization request resolves, instead of presenting unresolved data as empty.
- Updated dependencies
  - @brightweblabs/infra@0.7.0
  - @brightweblabs/app-shell@0.10.0
  - @brightweblabs/core-auth@0.9.2

## 0.11.0

### Minor Changes

- Make collection searches and filters feel immediate across CRM, Projects, and Admin with abortable requests, search-only debouncing, pending feedback, and privacy-safe timing metrics. Filter Admin user searches at the role-assignment level so result counts and pagination include only matching profiles.

### Patch Changes

- Updated dependencies
- Updated dependencies [f12ce99]
  - @brightweblabs/infra@0.6.0
  - @brightweblabs/theme@0.7.1
  - @brightweblabs/ui@1.4.1
  - @brightweblabs/app-shell@0.9.3
  - @brightweblabs/core-auth@0.9.1

## 0.10.4

### Patch Changes

- 2312a99: Add staff-facing consent-topic creation, editing, activation, and ordering with scaffolded API routes. Aggregate project task counters in a security-invoker database view and use a planned count for the unfiltered task-dashboard total to keep portfolio and dashboard reads scalable.

## 0.10.3

### Patch Changes

- Updated dependencies [6bba363]
  - @brightweblabs/app-shell@0.9.2

## 0.10.2

### Patch Changes

- Updated dependencies
  - @brightweblabs/app-shell@0.9.1

## 0.10.1

### Patch Changes

- Register lazy project creation workflows with the shell action registry so collection actions become ready before their sheets are mounted.

## 0.10.0

### Minor Changes

- Add an authenticated Supabase Realtime activity stream with MQ-compatible notification and refresh coverage across the notification inbox, CRM, Admin, Dashboard, Projects portfolio/detail/board/account views, and project activity.

  Publish `app_activity_events` with domain-aware RLS, retain removed/deleted project audiences without broadening the canonical project ACL, and emit missing Admin role-change events so every supported mutation invalidates the matching live surfaces.

- Add reusable, responsive module top-bar composition with registry-gated CRM,
  Projects, and Admin controls, full CRM sorting parity, mobile access to route
  actions and notifications, and actor-aware notification inbox details.

  Generate the same route-driven toolbar integration for new and updated apps,
  without putting module behavior in application shell layouts.

### Patch Changes

- Updated dependencies [14c7881]
- Updated dependencies [a9508ef]
- Updated dependencies
- Updated dependencies [3d52715]
- Updated dependencies
- Updated dependencies [a475672]
  - @brightweblabs/core-auth@0.9.0
  - @brightweblabs/infra@0.5.0
  - @brightweblabs/app-shell@0.9.0
  - @brightweblabs/ui@1.4.0
  - @brightweblabs/theme@0.7.0

## 0.9.2

### Patch Changes

- c05dc17: Migrate package-owned interface typography to the canonical visual-role utilities while preserving contextual auth, report, dashboard, and compact-control sizing.
- abe0722: Page task and milestone enrichment queries past PostgREST's implicit 1000-row cap so project taskStats and health stay correct for task-heavy portfolios.
- a03392d: Toolbar actions now flow through a shell action registry (ShellActionsProvider / useShellAction) instead of fire-and-forget window events: header, breadcrumb, search, filter, and create controls stay disabled until the routed page has registered every handler they dispatch, so an interaction can never be silently swallowed (#84). Module action listeners migrated to the registry with a window-event compatibility bridge for shells without a provider; page-to-toolbar state sync events are unchanged. The CRM organization sheet also blocks re-submits while a save is in flight.
- 47cf33b: Order paginated task and milestone enrichment reads by primary key so multi-page project aggregates cannot skip or duplicate rows.
- Updated dependencies [1ecd0c1]
- Updated dependencies [c05dc17]
- Updated dependencies [90c9bf0]
- Updated dependencies [abe0722]
- Updated dependencies [a03392d]
  - @brightweblabs/theme@0.5.1
  - @brightweblabs/app-shell@0.8.0
  - @brightweblabs/core-auth@0.7.3
  - @brightweblabs/ui@1.2.0

## 0.9.1

### Patch Changes

- 3364b17: Give aggregate Projects and Tasks dashboard handlers context-free route signatures, and typecheck an all-modules generated Platform fixture in the scaffold contract gate.

## 0.9.0

### Minor Changes

- 5c4cd96: Wire scaffolded dashboards to authenticated module-owned Projects, CRM, and Tasks data producers, preserve independent section failures, and enforce registration-to-endpoint parity in tests.

### Patch Changes

- Updated dependencies [5c4cd96]
  - @brightweblabs/app-shell@0.7.4

## 0.8.2

### Patch Changes

- Updated dependencies [a3cc06d]
  - @brightweblabs/app-shell@0.7.3

## 0.8.1

### Patch Changes

- Updated dependencies [c8070f6]
  - @brightweblabs/app-shell@0.7.2
  - @brightweblabs/core-auth@0.7.2

## 0.8.0

### Minor Changes

- 965edd4: Make Projects page navigation serializable across React Server/Client boundaries and update generated Projects routes to pass URL patterns.

  Direct `ProjectsPage`, `ProjectDetailPage`, and `ProjectTasksPage` consumers must rename the `detailHref`, `boardHref`, and optional `organizationHref` navigation callbacks to `detailHrefPattern`, `boardHrefPattern`, and optional `organizationHrefPattern` strings.

## 0.7.2

### Patch Changes

- Updated dependencies [e02eaad]
  - @brightweblabs/core-auth@0.7.1
  - @brightweblabs/app-shell@0.7.1

## 0.7.1

### Patch Changes

- Updated dependencies [44a415e]
  - @brightweblabs/app-shell@0.7.0

## 0.7.0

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

### Patch Changes

- Updated dependencies [10ae6b6]
  - @brightweblabs/theme@0.5.0
  - @brightweblabs/infra@0.4.0
  - @brightweblabs/core-auth@0.7.0
  - @brightweblabs/ui@1.1.1
  - @brightweblabs/app-shell@0.6.2

## 0.6.3

### Patch Changes

- Updated dependencies [032215e]
  - @brightweblabs/core-auth@0.6.1

## 0.6.2

### Patch Changes

- Updated dependencies [41fa7ee]
  - @brightweblabs/core-auth@0.6.0

## 0.6.1

### Patch Changes

- ba77169: Normalize Next.js as a library peer dependency, add the marketing scaffold manifest, and keep the core scaffold migration set aligned.
- 3655e23: Harden staff-only project surfaces, client project scoping, and client-visible project links.
- Updated dependencies [ba77169]
- Updated dependencies [7eafa76]
  - @brightweblabs/app-shell@0.6.1
  - @brightweblabs/core-auth@0.5.1
  - @brightweblabs/infra@0.3.3

## 0.6.0

### Minor Changes

- 41714ca: Add the read-only client projects list, detail, and account preview lens with account project data fallbacks.
- 1c7c288: Add authenticated Projects HTTP handlers and live preview API wiring.

### Patch Changes

- Updated dependencies [22e50aa]
- Updated dependencies [41714ca]
  - @brightweblabs/core-auth@0.5.0

## 0.5.0

### Minor Changes

- b0362c3: Ship the consolidated platform surface release: shell navigation, dashboard,
  theme switching, branded status pages, packaged authentication and invitation
  flows, Admin, CRM, Projects, and organization persistence. Add tokenized Geist
  typography, shared UI primitives, MQ parity, and accessibility and robustness
  hardening across those surfaces.

### Patch Changes

- Updated dependencies [b0362c3]
- Updated dependencies [b0362c3]
  - @brightweblabs/app-shell@0.6.0
  - @brightweblabs/core-auth@0.4.0
  - @brightweblabs/theme@0.4.0
  - @brightweblabs/ui@1.1.0
  - @brightweblabs/infra@0.3.2

## 0.4.4

### Patch Changes

- Updated dependencies [1a86493]
  - @brightweblabs/app-shell@0.5.0
  - @brightweblabs/ui@1.0.2

## 0.4.3

### Patch Changes

- @brightweblabs/ui@1.0.1
- @brightweblabs/app-shell@0.4.1

## 0.4.2

### Patch Changes

- 741ffec: Ship the BrightWeb v1 module manifest with the projects package.
- 3c0d84b: Align Supabase SSR and the shared Supabase client dependency across infrastructure, auth, and domain packages to avoid duplicate cookie implementations and incompatible client types.
- 090bc48: Align workspace UI consumers with the Lucide 1.x peer range required by `@brightweblabs/ui` 1.0.
- 3c0d84b: Complete module database ownership metadata, including cross-module integration objects, and align declared core compatibility with the published catalog.
- e7a7b89: Extract organizations, membership, invitations, and shared helpers into the organizations foundation module. Preserve the CRM organization-list alias and make CRM and Projects auto-resolve Organizations without forcing Projects to install CRM.
- Updated dependencies [80b69b1]
- Updated dependencies [3c0d84b]
- Updated dependencies [090bc48]
- Updated dependencies [2bb53ad]
- Updated dependencies [798e75f]
- Updated dependencies [3c0d84b]
- Updated dependencies [80b69b1]
- Updated dependencies [090bc48]
  - @brightweblabs/ui@1.0.0
  - @brightweblabs/infra@0.3.1
  - @brightweblabs/core-auth@0.3.4
  - @brightweblabs/app-shell@0.4.0

## 0.4.1

### Patch Changes

- 1550f0b: Expose the activity message composers through a dedicated `./activity-messages`
  subpath. The composers (`composeProjectMessage` / `composeCrmMessage`) are pure
  and client-safe, but the package root also re-exports server-only data
  functions, so importing them from the barrel pulled `server-only` into client
  bundles. Import from `@brightweblabs/module-projects/activity-messages` and
  `@brightweblabs/module-crm/activity-messages` in client components instead.

## 0.4.0

### Minor Changes

- cc8cfaa: Share the activity-feed presentation across packages, with
  language parameterised so each app supplies its own dictionary (pt-PT shipped
  as the default):

  - `@brightweblabs/ui` adds `./activity-format` (framework-free `MsgSeg` /
    `ActivityChange` types plus `formatActivityValue` and `toActivityChanges`,
    both taking injected field labels, person fields, locale and system/boolean
    words) and `./activity-message` (the `ActivityMessage` renderer). Both are
    also re-exported from the package root.
  - `@brightweblabs/module-projects` adds `composeProjectMessage(item, actor,
dict?)` with a `ProjectActivityDictionary` type and the default
    `ptProjectActivityDictionary`, plus `activityActorName`.
  - `@brightweblabs/module-crm` adds `composeCrmMessage(item, actor, dict?)` with
    a `CrmActivityDictionary` type and the default `ptCrmActivityDictionary`.

  Each module renders one written sentence per event (actor → verb → entity →
  change). Apps compose a cross-domain feed by dispatching on the event-type
  prefix to the relevant module composer and rendering the result with
  `ActivityMessage`.

- 0423b3c: Add `listProjectActivity(supabase, projectId)`, a dedicated, lazy-loadable
  project activity query adopted from the reference portal. It merges
  payload-referenced and directly-attributed `app_activity_events`, dedupes and
  caps the feed at 50 rows, and resolves every referenced profile id (actor plus
  member ids in `member_*`/`project_members_synced` payloads) to display names in
  a single query — enriching the payload with `profile_name`/`*_profile_names`
  so consumers render people instead of raw ids. Pairs with `getProjectDashboard`
  no longer loading activity inline (see previous release).
- c99a284: Adopt reference portal improvements as the baseline:

  - Use `count: "exact"` instead of `count: "planned"` for project portfolio
    stats and project list queries so totals are accurate rather than planner
    estimates.
  - `createProjectTask` now returns the single created `ProjectTask` (with
    assignee/reporter joins) instead of re-listing every task in the project.
    **Breaking:** the return type changes from `ProjectTask[]` to `ProjectTask`.
  - `getProjectDashboard` no longer eagerly loads the activity feed inline; it
    fetches the project row in parallel with tasks/milestones/links/members and
    returns `activity: []`. Activity moves to a dedicated lazy-loaded query in a
    follow-up release. **Breaking:** `ProjectDashboardData.activity` is now
    always empty from this function.

### Patch Changes

- Updated dependencies [cc8cfaa]
  - @brightweblabs/ui@0.4.0
  - @brightweblabs/app-shell@0.3.1

## 0.3.3

### Patch Changes

- fd505a0: Improve portal read performance by using planned display counts for CRM and project dashboards/lists, replacing CRM status row aggregation with head-only count queries, and adding read-path indexes to CRM and Projects module migrations.

## 0.3.2

### Patch Changes

- Updated dependencies [7a2c7b2]
  - @brightweblabs/infra@0.3.0
  - @brightweblabs/core-auth@0.3.3

## 0.3.1

### Patch Changes

- 8f595e8: Route project activity logging through `@brightweblabs/infra/server` `createServiceRoleClient()` so the module no longer directly reads legacy Supabase service-role environment variable names.

## 0.3.0

### Minor Changes

- Expand the projects module with full server-side project APIs (dashboard/detail retrieval, create/update/delete flows, tasks, milestones, links, member sync and assignable members) so consuming apps can drop duplicated local projects service layers.
- Add dedicated `contracts`, `types`, and `server` export entrypoints for module-only consumption in app code.

### Patch Changes

- Keep project queries safe for deployments where `public.profiles.phone` is absent by using phone-safe profile selects across the expanded server API.
- Switch package dependencies to published semver ranges so apps can consume the module as a direct package dependency outside the monorepo.

## 0.2.4

### Patch Changes

- 74144ef: Fix project portfolio queries to gracefully handle deployments where `public.profiles.phone` is missing by retrying without phone columns, while keeping `ownerPhone` and `organizationOwnerPhone` in the returned shape.

## 0.2.3

### Patch Changes

- 097992c: Align the published BrightWeb package line for platform scaffolds and move Supabase env validation to lazy runtime factories in infra.
- Updated dependencies [097992c]
  - @brightweblabs/core-auth@0.3.2
  - @brightweblabs/infra@0.2.2

## 0.2.2

### Patch Changes

- Keep the current projects portfolio profile query compatible with the current profile schema (stop exposing profile `phone` fields from project portfolio data when `public.profiles.phone` does not exist) and republish the package against the aligned auth and infra package line.
- Updated dependencies
  - @brightweblabs/core-auth@0.3.1
  - @brightweblabs/infra@0.2.1

## 0.2.1

### Patch Changes

- 1c51e1c: Avoid requiring `public.profiles.phone` in project portfolio queries so the package works with the current core profile schema.

## 0.2.0

### Minor Changes

- 6923aeb: Update latest Next release.

### Patch Changes

- Updated dependencies [6923aeb]
  - @brightweblabs/app-shell@0.3.0
  - @brightweblabs/core-auth@0.3.0
  - @brightweblabs/infra@0.2.0

## 0.1.3

### Patch Changes

- Updated dependencies [dd6fddd]
  - @brightweblabs/core-auth@0.2.0
  - @brightweblabs/app-shell@0.2.0

## 0.1.2

### Patch Changes

- ec7ca19: Minor changes to all modules.
- Updated dependencies [ec7ca19]
  - @brightweblabs/app-shell@0.1.2
  - @brightweblabs/core-auth@0.1.2
  - @brightweblabs/infra@0.1.1

## 0.1.1

### Patch Changes

- a36ed3b: Replace internal workspace protocol dependencies with published version ranges.
- Updated dependencies [a36ed3b]
  - @brightweblabs/app-shell@0.1.1

## 0.1.0

### Minor Changes

- Initial public release of the BrightWeb Labs platform packages.

### Patch Changes

- Updated dependencies
  - @brightweblabs/app-shell@0.1.0
  - @brightweblabs/infra@0.1.0
