---
description: Show, set or turn off Prism's session mode
disable-model-invocation: true
---

Arguments: $ARGUMENTS

The first word is the mode: `dev`, `qa`, `architect`, or `off`. Text after it
is a one-off rule for this session.

If the Prism prompt hook already answered with "Prism · mode", that is done.
Otherwise call `review_with` with `action: "mode"` and `mode` (and
`guideline` for the rest of the text); with no arguments, call it without
`mode` to show the current one. Say the result in one line.
