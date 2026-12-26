---
"create-bw-app": patch
---

Speed up staff reads of their own project memberships and of upcoming milestones when there are many projects, without changing who can see what. A new forward Projects migration checks the caller's admin and staff roles and project memberships once per query instead of once per row.
