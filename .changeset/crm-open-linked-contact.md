---
"@brightweblabs/module-crm": patch
---

Opening a contact from an organization now works for every contact, not only those on the first page of the contacts list. A link to a contact that no longer exists, or that the user cannot see, shows the normal list. `listCrmContacts` and `GET /api/crm/contacts` accept an optional `contactId`.
