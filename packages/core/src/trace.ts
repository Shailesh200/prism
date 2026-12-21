/**
 * Error to code (M-108 C6): read the stack frames out of a pasted stack trace
 * or CI log, and place each one in this repository — file, line, the
 * enclosing indexed symbol and the local commits that last touched the line.
 * Local only: git runs against the working copy, never a remote.
 */

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type {
  IndexSnapshot,
  TraceCommit,
  TraceFrame,
} from "@repo-prism/shared";

export type ParsedFrame = Pick<
  TraceFrame,
  "language" | "file" | "line" | "column" | "function"
>;

/** Frames kept from one trace; a CI log can repeat a trace many times. */
export const TRACE_FRAME_CAP = 50;
/** Frames that get a `git log -L` call (each is a git process). */
export const TRACE_GIT_CAP = 10;

const num = (s: string | undefined) => (s ? Number(s) : undefined);

type Rule = (line: string, previous: string) => ParsedFrame | null;

const RULES: readonly Rule[] = [
  // Python: File "app/x.py", line 12, in handler
  (l) => {
    const m = /^\s*File "([^"]+)", line (\d+)(?:, in (\S+))?/.exec(l);
    return m
      ? {
          language: "python",
          file: m[1]!,
          line: Number(m[2]),
          ...(m[3] ? { function: m[3] } : {}),
        }
      : null;
  },
  // C#: at Ns.Type.Method(args) in /src/File.cs:line 42
  (l) => {
    const m = /^\s*at (.+?)\(.*\) in (.+?\.cs):line (\d+)/.exec(l);
    return m
      ? { language: "csharp", file: m[2]!, line: Number(m[3]), function: m[1]! }
      : null;
  },
  // Java/Kotlin: at com.x.Foo.bar(Foo.java:12) — the package gives the folder.
  (l) => {
    const m =
      /^\s*at ([\w$.<>]+)\(([\w$-]+\.(?:java|kt|kts|scala)):(\d+)\)/.exec(l);
    if (!m) return null;
    const parts = m[1]!.split(".");
    const pkg = parts.slice(0, -2).join("/");
    return {
      language: "java",
      file: pkg ? `${pkg}/${m[2]}` : m[2]!,
      line: Number(m[3]),
      function: m[1]!,
    };
  },
  // Rust: panicked at src/main.rs:12:5  /  at ./src/lib.rs:3:9 (backtrace)
  (l, prev) => {
    const m = /(?:panicked at |^\s+at )'?([^\s:']+\.rs):(\d+)(?::(\d+))?/.exec(
      l,
    );
    if (!m) return null;
    const fn = /^\s*\d+:\s+(\S+)/.exec(prev)?.[1];
    return {
      language: "rust",
      file: m[1]!,
      line: Number(m[2]),
      ...(m[3] ? { column: Number(m[3]) } : {}),
      ...(fn ? { function: fn.replace(/::h[0-9a-f]{16}$/, "") } : {}),
    };
  },
  // Go: \t/src/pkg/x.go:12 +0x1d (function on the line before), or x_test.go:12: msg
  (l, prev) => {
    const m = /^\s+(\S+\.go):(\d+)(?: \+0x[0-9a-f]+|:|\s*$)/.exec(l);
    if (!m) return null;
    const fn = /^(\S+)\(.*\)$/.exec(prev.trim())?.[1];
    return {
      language: "go",
      file: m[1]!,
      line: Number(m[2]),
      ...(fn ? { function: fn } : {}),
    };
  },
  // PHP: #0 /src/x.php(12): Foo->bar()  /  in /src/x.php on line 12  /  /src/x.php:12
  (l) => {
    const m =
      /^#\d+ (.+?\.php)\((\d+)\)(?:: (.+?)\()?/.exec(l) ??
      /(\S+\.php)(?: on line |:)(\d+)/.exec(l);
    return m
      ? {
          language: "php",
          file: m[1]!,
          line: Number(m[2]),
          ...(m[3] ? { function: m[3] } : {}),
        }
      : null;
  },
  // Ruby: /src/x.rb:12:in `meth'  /  from app/x.rb:12:in 'Foo#meth'
  (l) => {
    const m = /([^\s:]+\.(?:rb|rake)):(\d+)(?::in [`']([^'`]+)')?/.exec(l);
    return m
      ? {
          language: "ruby",
          file: m[1]!,
          line: Number(m[2]),
          ...(m[3] ? { function: m[3] } : {}),
        }
      : null;
  },
  // V8 (Node, browsers via Node): at fn (/src/x.ts:12:5)  /  at /src/x.ts:12:5
  (l) => {
    const m =
      /^\s*at (?:async )?(?:(.+?) \()?(?:file:\/\/)?([^\s()]+?):(\d+):(\d+)\)?\s*$/.exec(
        l,
      );
    return m
      ? {
          language: "javascript",
          file: m[2]!,
          line: Number(m[3]),
          column: num(m[4])!,
          ...(m[1] ? { function: m[1] } : {}),
        }
      : null;
  },
];

/** Every stack frame in `text`, in the order the trace lists them. */
export function parseStackTrace(text: string): ParsedFrame[] {
  const frames: ParsedFrame[] = [];
  const lines = text.split(/\r?\n/);
  let previous = "";
  for (const raw of lines) {
    // CI logs prefix each line with a timestamp; strip it.
    const line = raw.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z\s/, "");
    for (const rule of RULES) {
      const frame = rule(line, previous);
      if (frame && frame.line > 0) {
        const same = (a: string, b: string) =>
          a.replace(/^\.\//, "") === b.replace(/^\.\//, "");
        const last = frames.at(-1);
        if (!last || !same(last.file, frame.file) || last.line !== frame.line) {
          frames.push(frame);
        } else if (!last.function && frame.function) {
          // Rust prints the panic site, then the same frame with its function.
          frames[frames.length - 1] = { ...last, function: frame.function };
        }
        break;
      }
    }
    previous = line;
    if (frames.length >= TRACE_FRAME_CAP) break;
  }
  return frames;
}

/** Repo-relative path of a trace's file: exact under the root, else the longest suffix match. */
export function matchRepoPath(
  file: string,
  rootPath: string,
  repoFiles: readonly string[],
): string | undefined {
  let path = file.replace(/^file:\/\//, "").replaceAll("\\", "/");
  const root = rootPath.replaceAll("\\", "/").replace(/\/$/, "");
  if (path.startsWith(`${root}/`)) path = path.slice(root.length + 1);
  path = path.replace(/^\.\//, "");
  let best: string | undefined;
  for (const candidate of repoFiles) {
    if (
      // CI paths end with the repo path; Java's package path is a suffix of it.
      (path === candidate ||
        path.endsWith(`/${candidate}`) ||
        candidate.endsWith(`/${path}`)) &&
      (!best || candidate.length > best.length)
    ) {
      best = candidate;
    }
  }
  return best;
}

function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1)
    if (text[i] === "\n") starts.push(i + 1);
  return starts;
}

/** Innermost indexed symbol whose span covers `line` (1-based). */
export function enclosingSymbol(
  snapshot: IndexSnapshot,
  path: string,
  line: number,
): TraceFrame["symbol"] {
  const file = snapshot.files.find((f) => f.path === path);
  if (!file || file.symbols.length === 0) return undefined;
  let text: string;
  try {
    text = readFileSync(join(snapshot.rootPath, path), "utf8");
  } catch {
    return undefined; // deleted since indexing: no symbol to report
  }
  const starts = lineStarts(text);
  const from = starts[line - 1];
  if (from === undefined) return undefined;
  const to = (starts[line] ?? text.length + 1) - 1;
  const hit = file.symbols
    .filter((s) => s.start <= to && s.end >= from)
    .sort((a, b) => a.end - a.start - (b.end - b.start))[0];
  if (!hit) return undefined;
  let declared = 1;
  while (declared < starts.length && starts[declared]! <= hit.start)
    declared += 1;
  return { name: hit.name, kind: hit.kind, line: declared };
}

function git(rootPath: string, args: string[]): string | null {
  try {
    return execFileSync("git", ["-C", rootPath, ...args], {
      encoding: "utf8",
      maxBuffer: 4 * 1024 * 1024,
      timeout: 5_000,
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return null; // not a git repo, or the file is untracked: no history
  }
}

/** Files git tracks, so frames in unindexed languages still place. */
export function trackedFiles(rootPath: string): string[] {
  return (git(rootPath, ["ls-files"]) ?? "").split("\n").filter(Boolean);
}

/** Recent local commits that touched `path:line`, newest first. */
export function commitsForLine(
  rootPath: string,
  path: string,
  line: number,
  max = 3,
): TraceCommit[] {
  const out = git(rootPath, [
    "log",
    `-L${line},${line}:${path}`,
    `-n${max}`,
    "--date=short",
    "--format=%x00%h%x09%an%x09%ad%x09%s",
  ]);
  if (!out) return [];
  return out
    .split("\n")
    .filter((l) => l.startsWith("\0"))
    .map((l) => {
      const [sha = "", author = "", date = "", ...subject] = l
        .slice(1)
        .split("\t");
      return { sha, author, date, subject: subject.join("\t") };
    });
}
