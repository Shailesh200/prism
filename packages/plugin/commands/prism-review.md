---
description: Review the current change with its blast radius, and post it if asked
disable-model-invocation: true
---

Review the change the user is working on.

Follow the `prism` skill, "Reviewing a PR or a diff". If the user named a PR after the command,
review that; otherwise review the working tree and branch diff, discovering the
changed paths yourself rather than asking.

If the user wrote `--deep`, call `guard_session` with `review: true` and
`deep: true`, and run the independent second pass the brief describes: a fresh
subagent (not a fork) given only the reading pack and the decisions list,
rounds until one finds no Critical or High. With no subagents in this host,
skip it and say so in the Receipt line.

Any other text after the command is a one-off guideline for this review.

Lead the reply with the risk. Do not post the review anywhere unless the user
asked you to.
