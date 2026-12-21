/**
 * A comment-preserving key setter for JSONC files (Zed `settings.json`, Kilo
 * `kilo.jsonc`). Only the member Prism owns is inserted, replaced or removed;
 * every other byte, comments and trailing commas included, stays as it was.
 */
import { existsSync, readFileSync, rmSync } from "node:fs";

type Node =
  | {
      readonly kind: "object";
      readonly start: number;
      readonly end: number;
      readonly members: Member[];
    }
  | {
      readonly kind: "value";
      readonly start: number;
      readonly end: number;
      readonly value: unknown;
    };

type Member = {
  readonly key: string;
  readonly keyStart: number;
  readonly node: Node;
};

/** Parses JSONC into nodes with source offsets. Throws on malformed text. */
function parse(text: string): Node {
  let i = 0;
  const fail = (what: string): never => {
    throw new Error(`invalid JSONC at offset ${i}: ${what}`);
  };
  const skip = () => {
    for (;;) {
      while (i < text.length && /\s/.test(text[i]!)) i += 1;
      if (text.startsWith("//", i)) {
        const nl = text.indexOf("\n", i);
        i = nl < 0 ? text.length : nl + 1;
      } else if (text.startsWith("/*", i)) {
        const close = text.indexOf("*/", i + 2);
        if (close < 0) fail("unclosed comment");
        i = close + 2;
      } else return;
    }
  };
  const string = (): string => {
    const start = i;
    i += 1;
    while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
    if (i >= text.length) fail("unclosed string");
    i += 1;
    return JSON.parse(text.slice(start, i)) as string;
  };
  const value = (): Node => {
    skip();
    const start = i;
    const ch = text[i];
    if (ch === "{") {
      i += 1;
      const members: Member[] = [];
      for (;;) {
        skip();
        if (text[i] === "}") break;
        if (text[i] !== '"') fail("expected a key");
        const keyStart = i;
        const key = string();
        skip();
        if (text[i] !== ":") fail("expected ':'");
        i += 1;
        members.push({ key, keyStart, node: value() });
        skip();
        if (text[i] === ",") i += 1;
        else if (text[i] !== "}") fail("expected ',' or '}'");
      }
      i += 1;
      return { kind: "object", start, end: i, members };
    }
    if (ch === "[") {
      i += 1;
      const items: unknown[] = [];
      for (;;) {
        skip();
        if (text[i] === "]") break;
        items.push(plain(value()));
        skip();
        if (text[i] === ",") i += 1;
        else if (text[i] !== "]") fail("expected ',' or ']'");
      }
      i += 1;
      return { kind: "value", start, end: i, value: items };
    }
    if (ch === '"') return { kind: "value", start, end: i, value: string() };
    const literal = /^(-?\d+(\.\d+)?([eE][+-]?\d+)?|true|false|null)/.exec(
      text.slice(i),
    );
    if (!literal) fail("unexpected token");
    i += literal![0].length;
    return {
      kind: "value",
      start,
      end: i,
      value: JSON.parse(literal![0]) as unknown,
    };
  };
  const root = value();
  skip();
  if (i < text.length) fail("text after the root value");
  return root;
}

function plain(node: Node): unknown {
  return node.kind === "value"
    ? node.value
    : Object.fromEntries(node.members.map((m) => [m.key, plain(m.node)]));
}

/** The value at `key`, or undefined. */
export function readJsoncKey(
  text: string,
  key: readonly string[],
): unknown | undefined {
  let node = parse(text);
  for (const part of key) {
    if (node.kind !== "object") return undefined;
    const member = node.members.find((m) => m.key === part);
    if (!member) return undefined;
    node = member.node;
  }
  return plain(node);
}

function render(value: unknown, depth: number): string {
  return JSON.stringify(value, null, 2).replace(
    /\n/g,
    `\n${"  ".repeat(depth)}`,
  );
}

function rootObject(text: string, path: string) {
  const root = parse(text);
  if (root.kind !== "object") throw new Error(`${path} is not a JSON object`);
  return root;
}

/** `text` with `key` set to `value`. Unchanged when it already holds it. */
export function setJsoncText(
  text: string,
  key: readonly string[],
  value: unknown,
  path = "settings",
): string {
  if (text.trim() === "") text = "{}\n";
  let node: Node = rootObject(text, path);
  let depth = 1;
  for (const [index, part] of key.entries()) {
    if (node.kind !== "object")
      throw new Error(
        `${path}: ${key.slice(0, index).join(".")} is not an object`,
      );
    const member: Member | undefined = node.members.find((m) => m.key === part);
    const rest = key.slice(index + 1);
    if (!member) {
      // Build the missing tail as one value and insert it as the first member.
      const inserted = rest.reduceRight<unknown>(
        (inner, name) => ({ [name]: inner }),
        value,
      );
      const line = `${"  ".repeat(depth)}${JSON.stringify(part)}: ${render(inserted, depth)}`;
      const open = node.start + 1;
      return node.members.length === 0
        ? `${text.slice(0, node.start)}{\n${line}\n${"  ".repeat(depth - 1)}}${text.slice(node.end)}`
        : `${text.slice(0, open)}\n${line},${text.slice(open)}`;
    }
    if (rest.length === 0) {
      if (JSON.stringify(plain(member.node)) === JSON.stringify(value))
        return text;
      return `${text.slice(0, member.node.start)}${render(value, depth)}${text.slice(member.node.end)}`;
    }
    node = member.node;
    depth += 1;
  }
  return text;
}

/** `text` without `key`; parents it left empty go too. Undefined when absent. */
export function deleteJsoncText(
  text: string,
  key: readonly string[],
  path = "settings",
): string | undefined {
  const chain: Extract<Node, { kind: "object" }>[] = [rootObject(text, path)];
  for (const part of key.slice(0, -1)) {
    const member = chain[chain.length - 1]!.members.find((m) => m.key === part);
    if (!member || member.node.kind !== "object") return undefined;
    chain.push(member.node);
  }
  if (!chain[chain.length - 1]!.members.some((m) => m.key === key.at(-1)))
    return undefined;
  // Remove the highest member that would otherwise be left an empty object.
  let level = chain.length - 1;
  while (level > 0 && chain[level]!.members.length === 1) level -= 1;
  const target = chain[level]!.members.find((m) => m.key === key[level])!;
  const after = text.slice(target.node.end);
  const comma = /^\s*,/.exec(after);
  if (comma) {
    // `"k": v,` and the whitespace up to the next member.
    const lineStart = text.lastIndexOf("\n", target.keyStart) + 1;
    const from = /^\s*$/.test(text.slice(lineStart, target.keyStart))
      ? lineStart
      : target.keyStart;
    const tail = after.slice(comma[0].length).replace(/^[ \t]*\n?/, "");
    return `${text.slice(0, from)}${tail}`;
  }
  // The last member: take the comma before it instead.
  const before = text.slice(0, target.keyStart);
  const prev = before.search(/,\s*$/);
  const cut = prev >= 0 ? prev : before.replace(/\s*$/, "").length;
  return `${text.slice(0, cut)}${text.slice(target.node.end)}`;
}

/** Reads, sets and atomically writes `path`. */
export function setJsoncKey(
  path: string,
  key: readonly string[],
  value: unknown,
  write: (path: string, text: string) => void,
): void {
  const text = existsSync(path) ? readFileSync(path, "utf8") : "";
  const next = setJsoncText(text, key, value, path);
  if (next !== text) write(path, next.endsWith("\n") ? next : `${next}\n`);
}

/** Removes `key`; deletes the file when nothing else is left in it. */
export function deleteJsoncKey(
  path: string,
  key: readonly string[],
  write: (path: string, text: string) => void,
): boolean {
  if (!existsSync(path)) return false;
  const next = deleteJsoncText(readFileSync(path, "utf8"), key, path);
  if (next === undefined) return false;
  if (/^\s*\{\s*\}\s*$/.test(next)) rmSync(path, { force: true });
  else write(path, next);
  return true;
}
