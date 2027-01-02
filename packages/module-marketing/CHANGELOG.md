# @brightweblabs/module-marketing

## 0.5.6

### Patch Changes

- 6af60d5: "Send now" and scheduled campaigns queue all recipients and start delivery in one database transaction. Large sends start much faster, and an interrupted send leaves the campaign unchanged. If an older interrupted send left people queued who are no longer in the audience, they are kept as `skipped` and not emailed. Saved segment rules are still validated when sending, and their dates must be ISO 8601. Apply `20261226130000_marketing_segment_preview` and `20261226140000_marketing_atomic_send`, in that order; until then, sending works the old way.
- e88df69: Campaigns with more than 1,000 recipients are no longer marked as sent while some recipients are still waiting, and their sent and failed totals now cover everyone.
- aa1d20d: Compute segment analytics in the database instead of reading every message event into Node. The new `get_marketing_campaign_set_metrics` function is executable by the service role only. Apply `20261226110000_marketing_segment_metrics.sql` to get the faster path; until then, segment analytics keep using the previous queries.
- d7e8542: Segment previews now ask the database for the count and the first names in one call instead of downloading every contact after each rule change. Results are the same. Apply the `20261226130000_marketing_segment_preview` migration to get the faster path; until then, previews keep working the old way.
- ca1cf90: Marketing workflows no longer stop for good when a contact is deleted soon after its status changed. The activity scan now skips events whose contact no longer exists and continues with later ones. Any other database error still leaves the scan where it was, so no event is lost.
- Updated dependencies [262aa2f]
- Updated dependencies [578769d]
- Updated dependencies [e4b26d4]
- Updated dependencies [9d293b2]
- Updated dependencies [2a41d85]
- Updated dependencies [dba247f]
  - @brightweblabs/app-shell@0.17.0
  - @brightweblabs/infra@0.7.2
  - @brightweblabs/core-auth@0.12.5

## 0.5.5

### Patch Changes

- e220c5b: Update package repository URLs to `BrightWeb-HQ/brightweb-platform` after the GitHub owner transfer.
- 544eaa1: Include the MIT license and applicable upstream notices in published packages. New apps receive BRIGHTWEB-NOTICES.md. Updates to apps with a BrightWeb manifest add missing notices and preserve existing local notices.
- Updated dependencies [e220c5b]
- Updated dependencies [9991b23]
- Updated dependencies [544eaa1]
- Updated dependencies [17fbd84]
- Updated dependencies [9991b23]
  - @brightweblabs/app-shell@0.16.6
  - @brightweblabs/core-auth@0.12.4
  - @brightweblabs/infra@0.7.1
  - @brightweblabs/ui@1.5.8

## 0.5.4

### Patch Changes

- Updated dependencies [fabd657]
- Updated dependencies [fabd657]
- Updated dependencies [fabd657]
  - @brightweblabs/core-auth@0.12.3
  - @brightweblabs/ui@1.5.7
  - @brightweblabs/app-shell@0.16.5

## 0.5.3

### Patch Changes

- Updated dependencies [a7dbad1]
  - @brightweblabs/app-shell@0.16.4

## 0.5.2

### Patch Changes

- e75c7bb: Save workflow nodes in one service-only transaction, preserving retained node identities across reordering and rolling back deletions if any write fails. Reject foreign, missing or duplicate supplied node IDs. Delete individual nodes through a targeted transaction that preserves concurrent changes to other nodes. Serialize activation with node editing so a concurrent edit cannot activate an empty workflow. Existing applications must apply the atomic_marketing_workflow_nodes migration before upgrading the handlers; fresh applications include the mirrored migration.
- e75c7bb: Preserve newer campaign and workflow drafts when detail or save requests complete, serialize editor commands, and detach pending editor work when the client changes. Reload dashboard sections after a client replacement and reject old requests. Deduplicate pending notification dismissals so repeated callbacks do not send duplicate mutations. Keep clipboard feedback tied to the Social Media text actually copied. Remove unused private UI imports and bindings while retaining public props.
- e75c7bb: Keep late campaign deletion responses scoped to their editor, retain workflow identity after partial saves, and preserve local scheduling times. Require saving campaign drafts before send, schedule, or test actions. Give campaign draft, identity and commands one editor owner while collection updates remain ID-scoped; separate workflow run presentation. Extract editor models and recipient presentation, and share consent eligibility without a server/workflow import cycle or duplicate contact read. Reconcile Social Media selection and filters when plan content refreshes, including early calendar years.
- e75c7bb: Finish workflow saves after closing the editor and reconcile completed save, activation, pause, and deletion commands without replacing a newer draft or client collection.
- Updated dependencies [e75c7bb]
- Updated dependencies [e75c7bb]
- Updated dependencies [e75c7bb]
- Updated dependencies [e75c7bb]
  - @brightweblabs/app-shell@0.16.3
  - @brightweblabs/ui@1.5.6
  - @brightweblabs/core-auth@0.12.2

## 0.5.1

### Patch Changes

- ebdc5fc: Establish the same theme, base, components, utilities cascade order before every shared layered stylesheet and starter reset entry point. Independently emitted production CSS chunks can now load in any order without allowing the reset to erase authentication padding, heading typography, or calendar spacing. Existing component layers and client customization remain intact.
- Updated dependencies [ebdc5fc]
  - @brightweblabs/core-auth@0.12.1
  - @brightweblabs/app-shell@0.16.2
  - @brightweblabs/ui@1.5.5

## 0.5.0

### Minor Changes

- 18621d6: Add an authenticated, read-only Social Media plan surface with a monthly calendar, publication filters, briefs and copyable drafts. Client applications supply their own plan data and opt into navigation; the surface reuses portal UI and theme tokens.

### Patch Changes

- 18621d6: Separate client-owned social media content from shared presentation using a validated structured plan. Strategy screens now receive editorial text and semantic content from the website, while shared components own layout, styling, and interactions. Preserve staff/admin access and support omitted optional sections.
- 18621d6: Add structured Social Media measurement content with distinct deliveries, an interactive signal explorer, baseline and decision timing. Improve desktop hierarchy and preserve section navigation in the URL.

  Remove superseded Social Media styles, reuse theme spacing and typography tokens, and respect reduced motion in disclosure controls.

  Unify Plan, Campaigns and Measurement opening headers with a shared component and consistent typography, accent labels and spacing.

- 18621d6: Remove retired social media renderer styles, share reference URL validation, tighten reference types, and simplify category counts and filters. Avoid nested main landmarks and empty source disclosures; make standalone positioning rhythm optional. Standalone positioning fills the available width when its optional rhythm is absent.

## 0.4.25

### Patch Changes

- Updated dependencies [80915d3]
  - @brightweblabs/app-shell@0.16.1

## 0.4.24

### Patch Changes

- Updated dependencies [6d04f3f]
  - @brightweblabs/core-auth@0.12.0

## 0.4.23

### Patch Changes

- Updated dependencies [ba31576]
- Updated dependencies [456e836]
- Updated dependencies [a8c1e01]
- Updated dependencies [88aa2b8]
  - @brightweblabs/app-shell@0.16.0
  - @brightweblabs/core-auth@0.11.0
  - @brightweblabs/ui@1.5.4

## 0.4.22

### Patch Changes

- Updated dependencies [7e53c23]
  - @brightweblabs/core-auth@0.10.11
  - @brightweblabs/ui@1.5.3
  - @brightweblabs/app-shell@0.15.9

## 0.4.21

### Patch Changes

- Updated dependencies [9063aaa]
  - @brightweblabs/core-auth@0.10.10
  - @brightweblabs/ui@1.5.2
  - @brightweblabs/app-shell@0.15.8

## 0.4.20

### Patch Changes

- Updated dependencies [973f7e1]
  - @brightweblabs/app-shell@0.15.7

## 0.4.19

### Patch Changes

- Updated dependencies [612fe63]
  - @brightweblabs/app-shell@0.15.6

## 0.4.18

### Patch Changes

- Updated dependencies [60232ce]
  - @brightweblabs/app-shell@0.15.5
  - @brightweblabs/ui@1.5.1
  - @brightweblabs/core-auth@0.10.9

## 0.4.17

### Patch Changes

- Updated dependencies [d6795af]
  - @brightweblabs/app-shell@0.15.4

## 0.4.16

### Patch Changes

- Updated dependencies [95a44ed]
  - @brightweblabs/app-shell@0.15.3

## 0.4.15

### Patch Changes

- Updated dependencies [fb3bb21]
  - @brightweblabs/app-shell@0.15.2

## 0.4.14

### Patch Changes

- Updated dependencies [ce90992]
  - @brightweblabs/app-shell@0.15.1

## 0.4.13

### Patch Changes

- Updated dependencies [94e10d3]
- Updated dependencies [94e10d3]
- Updated dependencies [94e10d3]
  - @brightweblabs/app-shell@0.15.0

## 0.4.12

### Patch Changes

- cc7d41c: Standardize application surfaces on a single polymorphic Card recipe with explicit visual, density, and motion variants. Migrate dashboard and module cards to the shared foundation, preserve native link behavior for interactive project cards, and make dashboard project-card styling independent of route-level stylesheet loading.
- Updated dependencies [cc7d41c]
  - @brightweblabs/ui@1.5.0
  - @brightweblabs/app-shell@0.14.4
  - @brightweblabs/core-auth@0.10.8

## 0.4.11

### Patch Changes

- Updated dependencies [1de7902]
  - @brightweblabs/ui@1.4.11
  - @brightweblabs/app-shell@0.14.3
  - @brightweblabs/core-auth@0.10.7

## 0.4.10

### Patch Changes

- ef36f3d: Replace the oversized, uppercase, widely tracked label treatment with compact sentence-case typography across shared portal surfaces. Keep monospace and uppercase styling only for structured data such as project codes and initials.
- Updated dependencies [ac5871e]
- Updated dependencies [ef36f3d]
  - @brightweblabs/app-shell@0.14.2
  - @brightweblabs/core-auth@0.10.6
  - @brightweblabs/ui@1.4.10

## 0.4.9

### Patch Changes

- Updated dependencies [db5a6ab]
- Updated dependencies [9fc9ee5]
  - @brightweblabs/ui@1.4.9
  - @brightweblabs/app-shell@0.14.1
  - @brightweblabs/core-auth@0.10.5

## 0.4.8

### Patch Changes

- b083ca3: Mount the shared Sonner toaster from every app shell by default, with an escape hatch for custom or disabled toast regions. Remove duplicate route-scoped toaster mounts from generated apps, localize project clipboard feedback, use warning severity for partial admin role changes, add context-specific marketing validation messages, and read Project UI failures only from the public error envelope.
- Updated dependencies [b083ca3]
  - @brightweblabs/app-shell@0.14.0

## 0.4.7

### Patch Changes

- Updated dependencies [fa591ab]
- Updated dependencies [b065163]
  - @brightweblabs/ui@1.4.8
  - @brightweblabs/app-shell@0.13.0
  - @brightweblabs/core-auth@0.10.4

## 0.4.6

### Patch Changes

- Updated dependencies [69eb6d5]
  - @brightweblabs/app-shell@0.12.0

## 0.4.5

### Patch Changes

- Updated dependencies [da843d7]
  - @brightweblabs/app-shell@0.11.5

## 0.4.4

### Patch Changes

- Updated dependencies [4ba15c1]
  - @brightweblabs/app-shell@0.11.4

## 0.4.3

### Patch Changes

- 5b75161: Refocus the shared dashboard on today’s attention, active work, and recent CRM changes, and align the marketing workspace with shared shell chrome through a simpler campaign ledger, staged sending actions, and one authoritative create action per collection.
- 5b75161: Add optional task and project start dates with date-range validation, introduce an accessible BrightWeb selector with a fully styled popup across all package UI dropdowns, and organize task, CRM contact, CRM organization, and project creation sheets into consistent semantic sections.
- Updated dependencies [5b75161]
- Updated dependencies [5b75161]
  - @brightweblabs/app-shell@0.11.3
  - @brightweblabs/ui@1.4.7
  - @brightweblabs/core-auth@0.10.3

## 0.4.2

### Patch Changes

- Updated dependencies [29ae3b0]
  - @brightweblabs/ui@1.4.6
  - @brightweblabs/app-shell@0.11.2
  - @brightweblabs/core-auth@0.10.2

## 0.4.1

### Patch Changes

- 05e0902: Standardize platform actions on the flat Projects button treatment and migrate shell and module toolbars to the shared Button primitive.
- 05e0902: Add semantic KPI and structured-data typography roles, then align headings,
  labels, metadata, controls, and numeric values with their intended shared roles.
- Updated dependencies [05e0902]
- Updated dependencies [05e0902]
  - @brightweblabs/ui@1.4.5
  - @brightweblabs/app-shell@0.11.1
  - @brightweblabs/core-auth@0.10.1

## 0.4.0

### Minor Changes

- 9518642: Add lifecycle-safe deletion UI and APIs for projects, organizations, CRM records, marketing resources, recipients, invitations, and per-user notification dismissal. Generated applications now include the required routes, permission wiring, and database migration.

### Patch Changes

- Updated dependencies [9518642]
  - @brightweblabs/app-shell@0.11.0
  - @brightweblabs/core-auth@0.10.0

## 0.3.3

### Patch Changes

- Updated dependencies [360f518]
  - @brightweblabs/app-shell@0.10.3
  - @brightweblabs/ui@1.4.4
  - @brightweblabs/core-auth@0.9.5

## 0.3.2

### Patch Changes

- Updated dependencies [9547657]
  - @brightweblabs/ui@1.4.3
  - @brightweblabs/app-shell@0.10.2
  - @brightweblabs/core-auth@0.9.4

## 0.3.1

### Patch Changes

- Updated dependencies
  - @brightweblabs/ui@1.4.2
  - @brightweblabs/app-shell@0.10.1
  - @brightweblabs/core-auth@0.9.3

## 0.3.0

### Minor Changes

- 2312a99: Add staff-facing consent-topic creation, editing, activation, and ordering with scaffolded API routes. Aggregate project task counters in a security-invoker database view and use a planned count for the unfiltered task-dashboard total to keep portfolio and dashboard reads scalable.
- Standardize faster cancellable, observable latest-request behavior across collection surfaces; add authoritative CRM organization and joined timeline search plus aggregate dashboard metrics; add paginated Marketing search, filters, create actions, toolbar registration, and lazy analytics loading; preserve useful rows while requests refresh; and scaffold database indexes for contains-search and common filters.

### Patch Changes

- Keep campaign recipients, workflow runs, and segment previews in explicit loading or unavailable states until their requests resolve, instead of flashing final empty states.
- Updated dependencies
  - @brightweblabs/infra@0.7.0
  - @brightweblabs/app-shell@0.10.0
  - @brightweblabs/core-auth@0.9.2

## 0.2.15

### Patch Changes

- Updated dependencies
- Updated dependencies [f12ce99]
  - @brightweblabs/infra@0.6.0
  - @brightweblabs/ui@1.4.1
  - @brightweblabs/app-shell@0.9.3
  - @brightweblabs/core-auth@0.9.1

## 0.2.14

### Patch Changes

- Updated dependencies [6bba363]
  - @brightweblabs/app-shell@0.9.2

## 0.2.13

### Patch Changes

- Updated dependencies
  - @brightweblabs/app-shell@0.9.1

## 0.2.12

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

## 0.2.10

### Patch Changes

- c05dc17: Migrate package-owned interface typography to the canonical visual-role utilities while preserving contextual auth, report, dashboard, and compact-control sizing.
- 90c9bf0: Converge theme state on one BrightWeb provider, default new apps to the system theme, improve packaged auth geometry and accessibility, make pnpm plus keepalive setup reproducible in generated apps, and bound Marketing audience processing.
- cc1af39: Process persisted Resend events and all derived recipient, suppression, and subscription mutations in one retry-safe database transaction.
- Updated dependencies [c05dc17]
- Updated dependencies [90c9bf0]
- Updated dependencies [abe0722]
- Updated dependencies [a03392d]
  - @brightweblabs/app-shell@0.8.0
  - @brightweblabs/core-auth@0.7.3
  - @brightweblabs/ui@1.2.0

## 0.2.9

### Patch Changes

- Updated dependencies [5c4cd96]
  - @brightweblabs/app-shell@0.7.4

## 0.2.8

### Patch Changes

- Updated dependencies [a3cc06d]
  - @brightweblabs/app-shell@0.7.3

## 0.2.7

### Patch Changes

- Updated dependencies [c8070f6]
  - @brightweblabs/app-shell@0.7.2
  - @brightweblabs/core-auth@0.7.2

## 0.2.6

### Patch Changes

- Updated dependencies [e02eaad]
  - @brightweblabs/core-auth@0.7.1
  - @brightweblabs/app-shell@0.7.1

## 0.2.5

### Patch Changes

- 29774b0: Read marketing data with the service role instead of the caller's session.

  `MarketingPage` gated on `requireServerPageRoleAccess(["staff", "admin"])` and
  then reused that request-scoped client for every read. All marketing tables are
  service-role-only — RLS grants no policy to `authenticated` — so:

  - campaigns, topics, workflows and analytics silently returned **empty**, and
  - `marketing_segments`, which additionally revokes the table grant from
    `authenticated`, threw `permission denied for table marketing_segments`.

  The page therefore returned a 500, and would have rendered blank even if
  segments had not been revoked. Found on a live deployment, where `/marketing`
  failed with that digest while every other surface worked.

  The role gate still runs against the caller's session; only the data reads use
  `createServiceRoleClient()`. Apps without `SUPABASE_SECRET_DEFAULT_KEY` now get
  an explicit error naming the missing variable rather than an empty page.

- Updated dependencies [44a415e]
  - @brightweblabs/app-shell@0.7.0

## 0.2.4

### Patch Changes

- Updated dependencies [10ae6b6]
  - @brightweblabs/infra@0.4.0
  - @brightweblabs/core-auth@0.7.0
  - @brightweblabs/ui@1.1.1
  - @brightweblabs/app-shell@0.6.2

## 0.2.3

### Patch Changes

- Updated dependencies [032215e]
  - @brightweblabs/core-auth@0.6.1

## 0.2.2

### Patch Changes

- Updated dependencies [41fa7ee]
  - @brightweblabs/core-auth@0.6.0

## 0.2.1

### Patch Changes

- 89b5a6e: Style the marketing workspaces and align the UI client, HTTP handlers, and localized interface contract.
- b9575c3: Fix campaign and workflow consent enforcement, delivery recovery, activity triggers, and the CRM event manifest declaration.
- Updated dependencies [ba77169]
- Updated dependencies [7eafa76]
  - @brightweblabs/app-shell@0.6.1
  - @brightweblabs/core-auth@0.5.1
  - @brightweblabs/infra@0.3.3

## 0.2.0

### Minor Changes

- a4e9cf7: Add consent-aware marketing workflow automation, activity triggers, worker processing, and staff REST endpoints.
- 43acafa: Add the consent-aware campaign sending backbone, including campaign persistence,
  recipient expansion, an injectable email worker, Resend delivery, verified
  webhooks, and staff-gated API handlers.
- 401b93e: Introduce the consent-first Marketing module with topic subscriptions, stable unsubscribe tokens, suppression checks, and public token-gated unsubscribe handlers.
- dbc9a46: Add saved marketing audience segments, staff APIs, live previews, and consent-safe campaign targeting.
- 794b281: Add the staff-facing Marketing campaign workspace UI: an injectable UI client,
  pt-PT dictionary, the campaign list and editor (topic picker, body with a
  personalization token picker, and send/schedule/cancel/retry/test controls with
  a recipient-status panel), a topics endpoint, and shell nav registration.
- 6e2948c: Add the staff-facing workflow workspace with trigger configuration, a linear ordered step editor, activation controls, and recent run visibility.
- cce8a81: Add staff-only marketing analytics with unique-recipient engagement rates and campaign queue breakdowns.

### Patch Changes

- Updated dependencies [22e50aa]
- Updated dependencies [41714ca]
  - @brightweblabs/core-auth@0.5.0
