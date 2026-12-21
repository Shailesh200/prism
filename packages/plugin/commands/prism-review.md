---
description: Review the current change with its blast radius, and post it if asked
disable-model-invocation: true
---

Review the change the user is working on.

Arguments: $ARGUMENTS

Leading words that name a lens (`architect`, `qa`, `dev`, or a custom lens)
are the lenses to review with: pass them to `review_with`. The rest is extra
instructions for this review: follow them on top of the method, never instead
of it.

Follow the `prism` skill, "Reviewing a PR or a diff". If the user named a PR after the command,
review that; otherwise review the working tree and branch diff, discovering the
changed paths yourself rather than asking.

Lead the reply with the risk. Do not post the review anywhere unless the user
asked you to.
