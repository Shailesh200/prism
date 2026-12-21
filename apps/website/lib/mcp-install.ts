/**
 * The MCP entry to add by hand, per agent. It launches the published
 * `@prismapp/mcp-server` package (its one bin is `prism-mcp`) through npx,
 * with no version so npx takes whatever is latest. `PRISM_EXTRA_TOOLS` turns
 * on the receipt tool in that same entry, so there is no second config file.
 * The server finds its own bin on the PATH npx sets up. Checked with
 * `initialize` + `tools/list` against a packed install; see
 * lib/mcp-install.test.ts for the package facts it relies on.
 */

export const PRISM_MCP_SERVER_NAME = "prism";
export const PRISM_MCP_PACKAGE = "@prismapp/mcp-server";

export const PRISM_MCP_TRANSPORT = {
  command: "npx",
  args: ["-y", PRISM_MCP_PACKAGE],
  env: { PRISM_EXTRA_TOOLS: "receipt" },
} as const;

/** Claude Code (~/.claude.json or .mcp.json), Cursor (~/.cursor/mcp.json) and any MCP agent. */
export const PRISM_MCP_JSON_STRING = `${JSON.stringify(
  { mcpServers: { [PRISM_MCP_SERVER_NAME]: PRISM_MCP_TRANSPORT } },
  null,
  2,
)}\n`;

/** Codex (~/.codex/config.toml). */
export const PRISM_CODEX_TOML = `[mcp_servers.prism]
command = "npx"
args = [${PRISM_MCP_TRANSPORT.args.map((a) => JSON.stringify(a)).join(", ")}]

[mcp_servers.prism.env]
PRISM_EXTRA_TOOLS = "receipt"
`;

/** opencode (~/.config/opencode/opencode.json): a local server under `mcp`. */
export const PRISM_OPENCODE_JSON_STRING = `${JSON.stringify(
  {
    mcp: {
      [PRISM_MCP_SERVER_NAME]: {
        type: "local",
        command: [PRISM_MCP_TRANSPORT.command, ...PRISM_MCP_TRANSPORT.args],
        environment: PRISM_MCP_TRANSPORT.env,
        enabled: true,
      },
    },
  },
  null,
  2,
)}\n`;

/** Cursor's one-click MCP install: opens Cursor, which asks before it adds the server. */
export const PRISM_CURSOR_INSTALL_URL = `cursor://anysphere.cursor-deeplink/mcp/install?name=${PRISM_MCP_SERVER_NAME}&config=${encodeURIComponent(btoa(JSON.stringify(PRISM_MCP_TRANSPORT)))}`;

/** One server entry under `key`, in that host's JSON shape. */
function jsonUnder(key: string, entry: Record<string, unknown>): string {
  return `${JSON.stringify({ [key]: { [PRISM_MCP_SERVER_NAME]: entry } }, null, 2)}\n`;
}

/** Copilot in VS Code (.vscode/mcp.json): `servers`, with a transport type. */
export const PRISM_VSCODE_JSON_STRING = jsonUnder("servers", {
  type: "stdio",
  ...PRISM_MCP_TRANSPORT,
});

/** GitHub Copilot CLI (~/.copilot/mcp-config.json): `type: local` and its tool list. */
export const PRISM_COPILOT_JSON_STRING = jsonUnder("mcpServers", {
  type: "local",
  ...PRISM_MCP_TRANSPORT,
  tools: ["*"],
});

/** Zed (settings.json): `context_servers`. */
export const PRISM_ZED_JSON_STRING = jsonUnder(
  "context_servers",
  PRISM_MCP_TRANSPORT,
);

/** Amp (~/.config/amp/settings.json): the flat `amp.mcpServers` key. */
export const PRISM_AMP_JSON_STRING = jsonUnder(
  "amp.mcpServers",
  PRISM_MCP_TRANSPORT,
);

/** Goose (~/.config/goose/config.yaml): a stdio extension. */
export const PRISM_GOOSE_YAML = `extensions:
  ${PRISM_MCP_SERVER_NAME}:
    name: ${PRISM_MCP_SERVER_NAME}
    type: stdio
    cmd: ${PRISM_MCP_TRANSPORT.command}
    args: [${PRISM_MCP_TRANSPORT.args.map((a) => JSON.stringify(a)).join(", ")}]
    envs:
      PRISM_EXTRA_TOOLS: receipt
    enabled: true
    timeout: 300
`;
