---
"@brightweblabs/module-marketing": patch
"create-bw-app": patch
---

Segment previews now ask the database for the count and the first names in one call instead of downloading every contact after each rule change. Results are the same. Apply the `20261226130000_marketing_segment_preview` migration to get the faster path; until then, previews keep working the old way.
