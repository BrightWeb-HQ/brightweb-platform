---
"@brightweblabs/module-admin": minor
---

Load the invitations of every organization on the users page in one request instead of one per organization. The page now also shows invitations for organizations beyond the first 100, up to 5,000 invitations in total. No app route changes are needed: the existing `GET /api/admin/users/invitations` response only gains `organizationInvitations` when the packaged UI asks for it, and the UI falls back to the previous requests when the field is missing. `next` is now a declared peer dependency, as in the other server packages.
