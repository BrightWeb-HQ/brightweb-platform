---
"@brightweblabs/infra": patch
"@brightweblabs/app-shell": patch
"@brightweblabs/module-crm": patch
"@brightweblabs/module-projects": patch
---

Refresh less often while live activity keeps arriving. The first event still refreshes as quickly as before. During a steady stream, refreshes are spaced by how long the last one took, between half a second and two seconds apart, and one always follows the last event. The CRM dashboard, the project page and the project activity card also wait for a live refresh in flight instead of starting another, so slow responses reach the screen during a burst. While the browser tab is hidden or offline, live refreshes wait and run once when the tab is visible and online again. Refreshes after saving, searching or filtering stay immediate.
