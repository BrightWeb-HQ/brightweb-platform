---
"@brightweblabs/app-shell": patch
"create-bw-app": patch
---

Stop counting unread notifications at 100. A new core migration makes `current_notification_summary` return an exact `unread_count` up to 99, and 100 for "100 or more", instead of permission-checking the whole activity feed on every poll. The alerts menu label and its screen-reader text now say "99+" above 99. Either side can be updated first: an older app shell with the new migration announces 100 when there are more.
