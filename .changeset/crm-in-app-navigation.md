---
"@brightweblabs/app-shell": minor
"@brightweblabs/module-crm": patch
---

CRM buttons that move between Contacts and Organizations now navigate inside the app instead of reloading it. The new `useShellNavigate` hook in app-shell opens same-origin pages with the Next.js router and leaves other origins, links to the current page, and UI rendered outside the App Router to the browser.
