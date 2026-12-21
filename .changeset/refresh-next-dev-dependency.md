---
"@brightweblabs/app-shell": patch
"@brightweblabs/core-auth": patch
"@brightweblabs/infra": patch
"@brightweblabs/module-projects": patch
"create-bw-app": patch
---

Build and test against Next.js 16.4.5, which contains the current Next.js security fixes. This changes a development dependency only: runtime dependencies and the supported `next` peer range (`^16.0.0`) stay the same. New apps start on the matching package versions.
