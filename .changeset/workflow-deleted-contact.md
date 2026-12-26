---
"@brightweblabs/module-marketing": patch
---

Marketing workflows no longer stop for good when a contact is deleted soon after its status changed. The activity scan now skips events whose contact no longer exists and continues with later ones. Any other database error still leaves the scan where it was, so no event is lost.
