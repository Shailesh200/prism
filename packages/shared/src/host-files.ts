/**
 * Writers for agent host config files (`prism install`, `prism setup apply`).
 *
 * Every write is atomic (temp file + rename) and skipped when the bytes would
 * not change, so running either command twice touches nothing. Each writer has
 * a pure `*Text` twin that returns the next file text, so a dry run can show
 * the diff without writing.
 *
 * Node-only. Import from `@repo-prism/shared/host-files`, never the barrel.
 */
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";

/** Who manages a text block: `prism install` or `prism setup apply`. */
export type BlockOwner = "install" | "setup";
export type BlockKind = "md" | "toml";

const MARKERS: Record<BlockOwner, Record<BlockKind, [string, string]>> = {
  install: {
    md: [
      "<!-- prism:begin (managed by `prism install`; edit outside this block) -->",
      "<!-- prism:end -->",
    ],
    toml: ["# prism:begin (managed by `prism install`)", "# prism:end"],
  },
  setup: {
    md: [
      "<!-- prism-setup:begin (managed by `prism setup apply` from prism.setup.json; edit that file) -->",
      "<!-- prism-setup:end -->",
    ],
    toml: [
      "# prism-setup:begin (managed by `prism setup apply` from prism.setup.json)",
      "# prism-setup:end",
    ],
  },
};

export function blockMarkers(
  kind: BlockKind,
  owner: BlockOwner = "install",
): [string, string] {
  return MARKERS[owner][kind];
}

/** The file's text, or null when it does not exist. */
export function readTextOrNull(path: string): string | null {
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

/** Writes only when the content differs, so a second run touches nothing. */
export function atomicWrite(path: string, text: string): void {
  if (existsSync(path) && readFileSync(path, "utf8") === text) return;
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.prism-${process.pid}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

function parseJsonObject(
  text: string | null,
  path: string,
): Record<string, unknown> {
  if (text === null || text.trim() === "") return {};
  const raw = JSON.parse(text) as unknown;
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new Error(`${path} is not a JSON object`);
  return raw as Record<string, unknown>;
}

export function readJsonObject(path: string): Record<string, unknown> {
  return parseJsonObject(readTextOrNull(path), path);
}

/**
 * The file text with `key` set to `value`. The same value already there
 * returns the text unchanged (the user's formatting stays).
 */
export function jsonWithKeyText(
  text: string | null,
  key: readonly string[],
  value: unknown,
  path = "JSON file",
): string {
  const root = parseJsonObject(text, path);
  let cursor: Record<string, unknown> = root;
  for (const part of key.slice(0, -1)) {
    const next = cursor[part];
    if (!next || typeof next !== "object" || Array.isArray(next))
      cursor[part] = {};
    cursor = cursor[part] as Record<string, unknown>;
  }
  const last = key[key.length - 1] as string;
  if (text !== null && JSON.stringify(cursor[last]) === JSON.stringify(value))
    return text;
  cursor[last] = value;
  return `${JSON.stringify(root, null, 2)}\n`;
}

export function setJsonKey(
  path: string,
  key: readonly string[],
  value: unknown,
): void {
  const before = readTextOrNull(path);
  const next = jsonWithKeyText(before, key, value, path);
  if (next !== before) atomicWrite(path, next);
}

/** Writes the object back; deletes the file when nothing is left in it. */
export function writeOrDropJson(
  path: string,
  root: Record<string, unknown>,
): void {
  if (Object.keys(root).length === 0) rmSync(path, { force: true });
  else atomicWrite(path, `${JSON.stringify(root, null, 2)}\n`);
}

export function deleteJsonKey(path: string, key: readonly string[]): boolean {
  if (!existsSync(path)) return false;
  const root = readJsonObject(path);
  const chain: Record<string, unknown>[] = [root];
  for (const part of key.slice(0, -1)) {
    const next: unknown = chain[chain.length - 1]?.[part];
    if (!next || typeof next !== "object") return false;
    chain.push(next as Record<string, unknown>);
  }
  const last = key[key.length - 1] as string;
  const parent = chain[chain.length - 1]!;
  if (!(last in parent)) return false;
  delete parent[last];
  // Drop the parents the key left empty (`mcpServers: {}`), deepest first.
  for (let i = chain.length - 1; i > 0; i -= 1) {
    if (Object.keys(chain[i]!).length > 0) break;
    delete chain[i - 1]![key[i - 1] as string];
  }
  writeOrDropJson(path, root);
  return true;
}

export function blockHash(body: string): string {
  return createHash("sha256").update(body.trim()).digest("hex").slice(0, 12);
}

/** Text between the markers, or undefined when the block is absent. */
export function readBlock(
  path: string,
  kind: BlockKind,
  owner: BlockOwner = "install",
): string | undefined {
  const text = readTextOrNull(path);
  if (text === null) return undefined;
  const [begin, end] = blockMarkers(kind, owner);
  const start = text.indexOf(begin);
  const stop = text.indexOf(end);
  if (start < 0 || stop < start) return undefined;
  return text.slice(start + begin.length, stop).trim();
}

/** The file text with the managed block set to `body` (added at the end when absent). */
export function blockText(
  text: string | null,
  kind: BlockKind,
  body: string,
  owner: BlockOwner = "install",
): string {
  const [begin, end] = blockMarkers(kind, owner);
  const block = `${begin}\n${body.trim()}\n${end}`;
  const current = text ?? "";
  const start = current.indexOf(begin);
  const stop = current.indexOf(end);
  return start >= 0 && stop > start
    ? `${current.slice(0, start)}${block}${current.slice(stop + end.length)}`
    : `${current}${current === "" || current.endsWith("\n\n") ? "" : current.endsWith("\n") ? "\n" : "\n\n"}${block}\n`;
}

export function writeBlock(
  path: string,
  kind: BlockKind,
  body: string,
  owner: BlockOwner = "install",
): void {
  atomicWrite(path, blockText(readTextOrNull(path), kind, body, owner));
}

/** Removes the block; deletes the file when nothing else is left. */
export function removeBlock(
  path: string,
  kind: BlockKind,
  owner: BlockOwner = "install",
): boolean {
  const text = readTextOrNull(path);
  if (text === null) return false;
  const [begin, end] = blockMarkers(kind, owner);
  const start = text.indexOf(begin);
  const stop = text.indexOf(end);
  if (start < 0 || stop < start) return false;
  const rest = `${text.slice(0, start).replace(/\n+$/, "\n")}${text.slice(stop + end.length).replace(/^\n+/, "")}`;
  if (rest.trim() === "") rmSync(path, { force: true });
  else atomicWrite(path, rest);
  return true;
}
