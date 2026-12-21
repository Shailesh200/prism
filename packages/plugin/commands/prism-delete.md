---
description: Delete a symbol only when Prism shows nothing uses it
disable-model-invocation: true
---

Symbol: $ARGUMENTS

Call `safe_delete` on the symbol the user named. If it reports users, list
them and stop: do not delete. If it reports none, delete the symbol and the
code only it used, then say what was removed.
