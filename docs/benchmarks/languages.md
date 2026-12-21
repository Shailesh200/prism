---
title: Language parsing (M-106)
description: "Index time, memory and import resolution for the tree-sitter languages on one public repo each."
---

# Language parsing benchmark (M-106)

Measured 2026-12-21 on an Apple Silicon laptop, Node 24.18.1, cold index (`cache: false`), one run each.
Each repo is a shallow clone at the commit shown. `localUnresolved` counts imports that name this repo's
own modules but found no file; everything else unresolved is a third-party or standard-library import.

| Language | Repo @ commit | Files parsed | Symbols | Index ms | Graph ms | RSS MB | Local imports unresolved | Test files with edges |
|---|---|---|---|---|---|---|---|---|
| Python | [pallets/click](https://github.com/pallets/click) @ `656c391` | 91 | 1,601 | 850 | 126 | 129 | 0 | 59 / 59 |
| Go | [spf13/cobra](https://github.com/spf13/cobra) @ `7e34714` | 36 | 727 | 439 | 125 | 130 | 0 | 17 / 17 |
| Java | [google/gson](https://github.com/google/gson) @ `e44a74a` | 271 | 4,351 | 995 | 48 | 144 | 20 (generated protobuf classes) | 144 / 147 |
| Kotlin + Java | [square/moshi](https://github.com/square/moshi) @ `fda59ac` | 156 | 2,499 | 1,194 | 44 | 178 | 110 (see below) | 46 / 49 |
| C# | [jbogard/MediatR](https://github.com/jbogard/MediatR) @ `1fad4c7` | 160 | 1,466 | 783 | 46 | 107 | 10 (`Microsoft.*` packages) | 71 / 76 |
| Rust | [BurntSushi/ripgrep](https://github.com/BurntSushi/ripgrep) @ `3e85c6c` | 105 | 3,601 | 1,420 | 43 | 133 | 6 (enum-variant globs) | 14 / 17 |
| Ruby | [sinatra/sinatra](https://github.com/sinatra/sinatra) @ `2e3f791` | 147 | 1,219 | 1,677 | 20 | 228 | 0 | 81 / 91 |
| PHP | [slimphp/Slim](https://github.com/slimphp/Slim) @ `08606f7` | 125 | 1,014 | 469 | 20 | 165 | 0 | 40 / 53 |

Known gap: the Kotlin grammar (`@tree-sitter-grammars/tree-sitter-kotlin` 1.1.0) fails on a class header
followed by `private constructor(` on the next line, so moshi's `JsonReader` is not found and its importers
stay unresolved. The file still indexes; its other declarations are kept.
