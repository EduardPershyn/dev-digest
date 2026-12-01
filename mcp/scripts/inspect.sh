#!/usr/bin/env bash
#
# Check the MCP server with the MCP Inspector CLI: tools/list, then list_agents.
# Exits non-zero on any error. Needs the DevDigest API running and Node >= 22.23.4.
# The Inspector is fetched by npx on purpose; it is not a dependency.
set -euo pipefail

MCP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
API_URL="${DEVDIGEST_API_URL:-http://127.0.0.1:3001}"

inspect() {
  npx --yes @modelcontextprotocol/inspector@2.17.0 --cli \
    -e "DEVDIGEST_API_URL=$API_URL" "$@" \
    "$MCP_DIR/node_modules/.bin/tsx" "$MCP_DIR/src/index.ts"
}

# The Inspector may exit 0 for a tool result with isError, so check the JSON as well.
check() {
  node -e '
    const fs = require("node:fs");
    const result = JSON.parse(fs.readFileSync(0, "utf8"));
    const [what] = process.argv.slice(1);
    const fail = (why) => { console.error(`inspect: ${what}: ${why}`); process.exit(1); };
    if (result.isError) fail(result.content?.[0]?.text ?? "isError");
    const items = what === "tools/list" ? result.tools : result.structuredContent?.agents;
    if (!Array.isArray(items) || items.length === 0) fail("no items in the result");
    console.log(`${what}: ${items.map((i) => i.name).join(", ")}`);
  ' "$1"
}

tools="$(inspect --method tools/list)"
check tools/list <<<"$tools"
agents="$(inspect --method tools/call --tool-name list_agents)"
check list_agents <<<"$agents"
