---
"create-bw-app": patch
---

Generated apps include a CRM migration that checks Staff access to the CRM status log once per query instead of once per status change, so the CRM dashboard loads its statistics faster. Who can read the status log stays exactly the same.
