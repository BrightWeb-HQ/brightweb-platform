---
"create-bw-app": patch
---

Delete marketing campaigns with many recipients much faster. A new Marketing migration indexes `marketing_message_events.recipient_id`, so the database no longer scans every message event for each deleted recipient. Building the index briefly blocks writes to that table. Results and permissions stay the same.
