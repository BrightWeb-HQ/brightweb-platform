# @brightweblabs/module-orgs

## 0.8.1

### Patch Changes

- Updated dependencies [262aa2f]
- Updated dependencies [578769d]
- Updated dependencies [e4b26d4]
- Updated dependencies [9d293b2]
- Updated dependencies [2a41d85]
- Updated dependencies [dba247f]
  - @brightweblabs/app-shell@0.17.0
  - @brightweblabs/infra@0.7.2
  - @brightweblabs/core-auth@0.12.5

## 0.8.0

### Minor Changes

- 503bfa7: Let an app render its own invitation emails. `configureOrganizationInviteEmail(renderer)` and `configureAdminUserInviteEmail(renderer)` take a function that gets the worked-out invitation (accept link, role label, brand, logo, expiry label) and returns `{ subject, html, text }`. Sending, tags and error handling stay in the module. Without a renderer the emails are byte-identical to before; `buildDefaultOrganizationInviteEmail` and `buildDefaultAdminUserInviteEmail` expose that default.

## 0.7.7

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

## 0.7.6

### Patch Changes

- fabd657: Clarify copy for CRM records, organisation membership, internal project teams, project sharing and invitation acceptance. Explain queued member additions, immediate versus invited access, future-member project sharing and separately saved organisations. Show the selected invitation scope and distinguish portal profiles from organisation roles without changing permissions, defaults or invitation delivery behaviour.
- Updated dependencies [fabd657]
- Updated dependencies [fabd657]
- Updated dependencies [fabd657]
  - @brightweblabs/core-auth@0.12.3
  - @brightweblabs/ui@1.5.7
  - @brightweblabs/app-shell@0.16.5

## 0.7.5

### Patch Changes

- 75841f5: Protect profile identity across browser insert, update and upsert; resolve grants from current confirmed Auth identity and recheck it under transaction locks. Require confirmed first-admin setup and fail closed on conflicting identities. Apply Core/Admin/Orgs identity migrations atomically with checked prerequisites, and refuse invitation operations until their required SQL is installed.

## 0.7.4

### Patch Changes

- Updated dependencies [a7dbad1]
  - @brightweblabs/app-shell@0.16.4

## 0.7.3

### Patch Changes

- e75c7bb: Assign existing organization members through a service-only database transaction so membership, CRM linking, primary-contact selection and pending-invitation reconciliation commit together. Remove snapshot-based compensation that could delete concurrent grants or restore stale roles. Preserve per-person batch outcomes and the client-owned transactional contact hook. Custom asynchronous callbacks must migrate to that hook and explicitly acknowledge database integration before use. Existing applications must apply the new atomic direct-membership migration before upgrading the handlers; new applications include the mirrored migration.
- e75c7bb: Accept invitations through service-only, row-locked database transactions so access, CRM linkage, audit and invitation status commit together. Reuse acceptance during registration and retain identities after uncertain responses for safe retries. Report retained invitations accurately when delivery cleanup fails. New applications include the mirrored migrations; existing applications must apply the Admin/Orgs acceptance migrations and the CRM contact integration migration before using these acceptance handlers. Stock CRM callbacks are recognized through the shared integration contract; custom callbacks fail before mutation until deliberately migrated to a client-owned transactional hook and acknowledged with contactIntegration. Already accepted registration links never create identities or synchronize profile metadata.
- Updated dependencies [e75c7bb]
- Updated dependencies [e75c7bb]
- Updated dependencies [e75c7bb]
- Updated dependencies [e75c7bb]
  - @brightweblabs/app-shell@0.16.3
  - @brightweblabs/ui@1.5.6
  - @brightweblabs/core-auth@0.12.2

## 0.7.2

### Patch Changes

- Updated dependencies [ebdc5fc]
  - @brightweblabs/core-auth@0.12.1
  - @brightweblabs/app-shell@0.16.2
  - @brightweblabs/ui@1.5.5

## 0.7.1

### Patch Changes

- Updated dependencies [80915d3]
  - @brightweblabs/app-shell@0.16.1

## 0.7.0

### Minor Changes

- b4a578d: Centralize organization member outcomes, CRM profile linkage, resend support, zero-admin access management, project route orchestration, and exact package and migration provenance checks in the shared BrightWeb packages.

## 0.6.3

### Patch Changes

- Updated dependencies [6d04f3f]
  - @brightweblabs/core-auth@0.12.0

## 0.6.2

### Patch Changes

- Updated dependencies [ba31576]
- Updated dependencies [456e836]
- Updated dependencies [a8c1e01]
- Updated dependencies [88aa2b8]
  - @brightweblabs/app-shell@0.16.0
  - @brightweblabs/core-auth@0.11.0
  - @brightweblabs/ui@1.5.4

## 0.6.1

### Patch Changes

- Updated dependencies [7e53c23]
  - @brightweblabs/core-auth@0.10.11
  - @brightweblabs/ui@1.5.3
  - @brightweblabs/app-shell@0.15.9

## 0.6.0

### Minor Changes

- 9063aaa: Add client invitations tied to organizations, a CRM organization access page, invitation history, safe organization member role/removal operations, and shared branded invitation and authentication email designs. New CRM starters mount the organization detail route and organization member API handlers.

### Patch Changes

- Updated dependencies [9063aaa]
  - @brightweblabs/core-auth@0.10.10
  - @brightweblabs/ui@1.5.2
  - @brightweblabs/app-shell@0.15.8

## 0.5.7

### Patch Changes

- Updated dependencies [973f7e1]
  - @brightweblabs/app-shell@0.15.7

## 0.5.6

### Patch Changes

- Updated dependencies [612fe63]
  - @brightweblabs/app-shell@0.15.6

## 0.5.5

### Patch Changes

- Updated dependencies [60232ce]
  - @brightweblabs/app-shell@0.15.5
  - @brightweblabs/ui@1.5.1
  - @brightweblabs/core-auth@0.10.9

## 0.5.4

### Patch Changes

- Updated dependencies [d6795af]
  - @brightweblabs/app-shell@0.15.4

## 0.5.3

### Patch Changes

- Updated dependencies [95a44ed]
  - @brightweblabs/app-shell@0.15.3

## 0.5.2

### Patch Changes

- Updated dependencies [fb3bb21]
  - @brightweblabs/app-shell@0.15.2

## 0.5.1

### Patch Changes

- Updated dependencies [ce90992]
  - @brightweblabs/app-shell@0.15.1

## 0.5.0

### Minor Changes

- 94e10d3: Use one shared organization-creation sheet in CRM and Projects, including optional member invitations. Contact and project drafts now resume with the newly created organization selected, and both use the same compact, accessible plus button.

### Patch Changes

- Updated dependencies [94e10d3]
- Updated dependencies [94e10d3]
- Updated dependencies [94e10d3]
  - @brightweblabs/app-shell@0.15.0

## 0.4.12

### Patch Changes

- Updated dependencies [cc7d41c]
  - @brightweblabs/app-shell@0.14.4
  - @brightweblabs/core-auth@0.10.8

## 0.4.11

### Patch Changes

- @brightweblabs/app-shell@0.14.3
- @brightweblabs/core-auth@0.10.7

## 0.4.10

### Patch Changes

- Updated dependencies [ac5871e]
- Updated dependencies [ef36f3d]
  - @brightweblabs/app-shell@0.14.2
  - @brightweblabs/core-auth@0.10.6

## 0.4.9

### Patch Changes

- Updated dependencies [9fc9ee5]
  - @brightweblabs/app-shell@0.14.1
  - @brightweblabs/core-auth@0.10.5

## 0.4.8

### Patch Changes

- Updated dependencies [b083ca3]
  - @brightweblabs/app-shell@0.14.0

## 0.4.7

### Patch Changes

- Updated dependencies [b065163]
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

- Updated dependencies [5b75161]
- Updated dependencies [5b75161]
  - @brightweblabs/app-shell@0.11.3
  - @brightweblabs/core-auth@0.10.3

## 0.4.2

### Patch Changes

- @brightweblabs/app-shell@0.11.2
- @brightweblabs/core-auth@0.10.2

## 0.4.1

### Patch Changes

- Updated dependencies [05e0902]
- Updated dependencies [05e0902]
  - @brightweblabs/app-shell@0.11.1
  - @brightweblabs/core-auth@0.10.1

## 0.4.0

### Minor Changes

- 9518642: Add lifecycle-safe deletion UI and APIs for projects, organizations, CRM records, marketing resources, recipients, invitations, and per-user notification dismissal. Generated applications now include the required routes, permission wiring, and database migration.

### Patch Changes

- Updated dependencies [9518642]
  - @brightweblabs/app-shell@0.11.0
  - @brightweblabs/core-auth@0.10.0

## 0.3.20

### Patch Changes

- Updated dependencies [360f518]
  - @brightweblabs/app-shell@0.10.3
  - @brightweblabs/core-auth@0.9.5

## 0.3.19

### Patch Changes

- Updated dependencies [9547657]
  - @brightweblabs/app-shell@0.10.2
  - @brightweblabs/core-auth@0.9.4

## 0.3.18

### Patch Changes

- @brightweblabs/app-shell@0.10.1
- @brightweblabs/core-auth@0.9.3

## 0.3.17

### Patch Changes

- Updated dependencies
  - @brightweblabs/infra@0.7.0
  - @brightweblabs/app-shell@0.10.0
  - @brightweblabs/core-auth@0.9.2

## 0.3.16

### Patch Changes

- Updated dependencies
  - @brightweblabs/infra@0.6.0
  - @brightweblabs/app-shell@0.9.3
  - @brightweblabs/core-auth@0.9.1

## 0.3.15

### Patch Changes

- Updated dependencies [6bba363]
  - @brightweblabs/app-shell@0.9.2

## 0.3.14

### Patch Changes

- Updated dependencies
  - @brightweblabs/app-shell@0.9.1

## 0.3.13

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

## 0.3.11

### Patch Changes

- Updated dependencies [c05dc17]
- Updated dependencies [90c9bf0]
- Updated dependencies [abe0722]
- Updated dependencies [a03392d]
  - @brightweblabs/app-shell@0.8.0
  - @brightweblabs/core-auth@0.7.3

## 0.3.10

### Patch Changes

- Updated dependencies [5c4cd96]
  - @brightweblabs/app-shell@0.7.4

## 0.3.9

### Patch Changes

- Updated dependencies [a3cc06d]
  - @brightweblabs/app-shell@0.7.3

## 0.3.8

### Patch Changes

- Updated dependencies [c8070f6]
  - @brightweblabs/app-shell@0.7.2
  - @brightweblabs/core-auth@0.7.2

## 0.3.7

### Patch Changes

- Updated dependencies [e02eaad]
  - @brightweblabs/core-auth@0.7.1
  - @brightweblabs/app-shell@0.7.1

## 0.3.6

### Patch Changes

- Updated dependencies [44a415e]
  - @brightweblabs/app-shell@0.7.0

## 0.3.5

### Patch Changes

- Updated dependencies [10ae6b6]
  - @brightweblabs/infra@0.4.0
  - @brightweblabs/core-auth@0.7.0
  - @brightweblabs/app-shell@0.6.2

## 0.3.4

### Patch Changes

- Updated dependencies [032215e]
  - @brightweblabs/core-auth@0.6.1

## 0.3.3

### Patch Changes

- Updated dependencies [41fa7ee]
  - @brightweblabs/core-auth@0.6.0

## 0.3.2

### Patch Changes

- Updated dependencies [ba77169]
- Updated dependencies [7eafa76]
  - @brightweblabs/app-shell@0.6.1
  - @brightweblabs/core-auth@0.5.1
  - @brightweblabs/infra@0.3.3

## 0.3.1

### Patch Changes

- Updated dependencies [22e50aa]
- Updated dependencies [41714ca]
  - @brightweblabs/core-auth@0.5.0

## 0.3.0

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
  - @brightweblabs/infra@0.3.2

## 0.2.3

### Patch Changes

- Updated dependencies [1a86493]
  - @brightweblabs/app-shell@0.5.0

## 0.2.2

### Patch Changes

- @brightweblabs/app-shell@0.4.1

## 0.2.1

### Patch Changes

- 775366c: Republish with resolved dependency ranges. 0.2.0 was published manually (npm publish) which bypassed workspace-protocol rewriting, shipping a literal `workspace:*` dependency on @brightweblabs/app-shell that is unresolvable for consumers. No code changes.

## 0.2.0

### Minor Changes

- e7a7b89: Extract organizations, membership, invitations, and shared helpers into the organizations foundation module. Preserve the CRM organization-list alias and make CRM and Projects auto-resolve Organizations without forcing Projects to install CRM.

### Patch Changes

- 3c0d84b: Align Supabase SSR and the shared Supabase client dependency across infrastructure, auth, and domain packages to avoid duplicate cookie implementations and incompatible client types.
- 3c0d84b: Complete module database ownership metadata, including cross-module integration objects, and align declared core compatibility with the published catalog.
- Updated dependencies [090bc48]
- Updated dependencies [798e75f]
- Updated dependencies [3c0d84b]
- Updated dependencies [80b69b1]
  - @brightweblabs/app-shell@0.4.0
