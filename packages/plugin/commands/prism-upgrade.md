---
description: Upgrade Prism to the latest release
disable-model-invocation: true
---

Run `prism upgrade` in the workspace. It installs the latest release with the
package manager that owns Prism and re-links the agents. Show its last line.
If it says it has no permission, show the exact command it printed for the
user to run; do not run it with elevated rights yourself. Tell the user to
start a new session so the new version loads.
