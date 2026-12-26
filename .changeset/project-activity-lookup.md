---
"@brightweblabs/module-projects": patch
"create-bw-app": patch
---

Open projects and finish task and milestone saves faster in apps with a long project history. A new Projects migration adds an index and a `get_project_activity` function, so a project's activity is found without permission-checking every project event in the app. Who can see an event does not change. The package keeps working before the migration is applied: it falls back to the previous queries.
