---
description: Show Prism's index of this repository and refresh it if stale
disable-model-invocation: true
---

Call `workspace_status`. If the index is missing or stale, run `prism index`
in the workspace and call `workspace_status` again.

Print, in a few lines: files and symbols indexed (node and edge counts), when
it was last indexed, and whether it is fresh.
