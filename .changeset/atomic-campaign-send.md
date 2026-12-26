---
"@brightweblabs/module-marketing": patch
"create-bw-app": patch
---

"Send now" and scheduled campaigns queue all recipients and start delivery in one database transaction. Large sends start much faster, and an interrupted send leaves the campaign unchanged. If an older interrupted send left people queued who are no longer in the audience, they are kept as `skipped` and not emailed. Saved segment rules are still validated when sending, and their dates must be ISO 8601. Apply `20261226130000_marketing_segment_preview` and `20261226140000_marketing_atomic_send`, in that order; until then, sending works the old way.
