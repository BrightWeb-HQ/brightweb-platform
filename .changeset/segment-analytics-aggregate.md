---
"@brightweblabs/module-marketing": patch
"create-bw-app": patch
---

Compute segment analytics in the database instead of reading every message event into Node. The new `get_marketing_campaign_set_metrics` function is executable by the service role only. Apply `20261226103000_marketing_segment_metrics.sql` to get the faster path; until then, segment analytics keep using the previous queries.
