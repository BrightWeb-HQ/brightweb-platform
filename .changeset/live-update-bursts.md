---
"@brightweblabs/infra": patch
"@brightweblabs/app-shell": patch
"@brightweblabs/module-crm": patch
"@brightweblabs/module-projects": patch
---

Refresh less often while live activity keeps arriving. The first event still refreshes as quickly as before. During a steady stream, each surface now refreshes at most once every two seconds, and always once more after the last event. The CRM dashboard, the project page and the project activity card also wait for a live refresh in flight instead of starting another, so slow responses reach the screen during a burst. Refreshes after saving, searching or filtering stay immediate.
