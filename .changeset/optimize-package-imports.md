---
"create-bw-app": patch
---

New platform apps load only the BrightWeb components each page uses. The generated `next.config.ts` now lists the BrightWeb UI entry points for the installed modules in Next's `experimental.optimizePackageImports`, so login and the app pages download less JavaScript. `create-bw-app update` adds the setting to existing platform apps that still manage `next.config.ts`; an app that owns the file has to add the lines itself.
