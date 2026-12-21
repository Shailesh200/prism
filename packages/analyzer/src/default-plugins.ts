import { createDevopsPlugin } from "./devops-plugin.js";
import { createNoopPlugin } from "./noop-plugin.js";
import { createSfcPlugin } from "./sfc-plugin.js";
import { createTextPlugin } from "./text-plugin.js";
import { createTreeSitterPlugins } from "./tree-sitter-plugin.js";
import { createTypescriptPlugin } from "./typescript-plugin.js";
import type { LanguagePlugin } from "./types.js";

/**
 * The plugins Core and the indexer register, in order. Extension owners
 * first; fallbacks last, and the text fallback very last so any specific
 * plugin (DevOps files, a future grammar) wins over it (M-109).
 */
export function createDefaultPlugins(): LanguagePlugin[] {
  return [
    createTypescriptPlugin(),
    createSfcPlugin(),
    ...createTreeSitterPlugins(),
    createNoopPlugin(),
    createDevopsPlugin(),
    createTextPlugin(),
  ];
}
