---
description: Keep this session in Prism's architect mode
disable-model-invocation: true
---

Put this session in Prism's Architect (plan: structure, boundaries, recorded decisions) mode. It stays on for every prompt
until `/prism-mode off`.

Arguments: $ARGUMENTS

If the Prism prompt hook already confirmed "Prism · mode", the mode is set.
Otherwise call `review_with` with `action: "mode"`, `mode: "architect"`, and any
text in the arguments as `guideline` (a one-off rule for this session).

Follow the architect lens procedure from now on, with that guideline. Confirm the
mode in one line, then do the task in the arguments if there is one.
