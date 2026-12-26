---
"create-bw-app": patch
---

Look the caller's role up once per query on the admin users page instead of once per user. The forward Admin migration keeps who can see which profiles and role assignments the same, and leaves customized policies unchanged.
