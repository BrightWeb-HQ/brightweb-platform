---
"create-bw-app": patch
---

Install newly introduced platform and module API starters during `bw upgrade` without refreshing customized files. Release-set upgrades now require review for API writes and unresolved missing files, including missing files on a no-op retry.

`bw doctor` warns when historical profile indexes precede the Admin table they require for a fresh database replay.
