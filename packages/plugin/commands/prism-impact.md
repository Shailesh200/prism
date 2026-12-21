---
description: What a file or symbol reaches, and the tests to run for it
disable-model-invocation: true
---

Target: $ARGUMENTS

Call `blast_radius` on the file or symbol the user named, then `test_impact`
on the same target.

Report the direct and transitive dependents with the risk band, then the
tests to run as the ready command `test_impact` gives. Quote what Prism
measured; do not invent dependents it did not report. Do not edit anything.
