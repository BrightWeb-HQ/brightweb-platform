---
"@brightweblabs/core-auth": patch
---

Run the signed-in access checks together instead of one after another, and share them between a layout and its page within one server render. Access is still granted only after `auth.getUser()` succeeds, and every status, message and log is unchanged. The profile lookup now calls the existing `current_profile_id` database function, so test stubs that imitate the Supabase API must answer it. No migration is needed.
