# `@devdigest/mcp` — the MCP server

Lets an MCP client (Claude Code) use DevDigest: pick a review agent, run it on a pull request
and answer from the stored findings. It is a separate stdio process that calls the DevDigest
API, so the API must be running for calls to work (the server itself starts without it).

## Connect Claude Code

```sh
cd mcp && npm ci          # once
./scripts/dev.sh          # in another terminal: Postgres + API (+ studio)
```

`.mcp.json` in the repo root registers the server as `devdigest`. Start `claude` in the repo and
approve it once; `claude mcp get devdigest` shows its state. Independent of `scripts/`: the
command is `mcp/node_modules/.bin/tsx mcp/src/index.ts`.

Then ask, with a repository imported in the studio: *Review PR #3 of owner/name using the Security Reviewer agent. Any
critical findings?*

## Tools

| Tool | Args | Returns |
|---|---|---|
| `list_agents` | — | `agents[]: {id, name, description, enabled}` |
| `run_agent_on_pr` | `repo`, `pr`, `agent` | run output (below); the only tool that writes |
| `get_findings` | `run_id`, or `repo` + `pr` (+ `agent`); `min_severity` | run output of a past run |
| `get_conventions` | `repo` | `conventions[]: {rule, category, evidence}` (accepted only), `pending` |
| `get_blast_radius` | `repo`, `pr` | `summary`, `changed_symbols` (count), `downstream[]: {symbol, callers[], endpoints_affected, crons_affected}`, `omitted_symbols`, `degraded`, `reason`, `note?` |

- `repo` is `owner/name`, `agent` a name or id; both ignore case.
- **Run output**: `run_id`, `status` (`done` / `running`), `agent`, `verdict`, `score`, `summary`,
  `counts` per severity, `findings[]`, `omitted`, `dismissed`, `note?`. Most severe first, at most 20
  findings; `omitted` counts the rest. `counts` is taken before `min_severity` and the cap, without
  dismissed findings. While `running`, `verdict`, `score`, `summary` and `counts` are `null`.
- `run_agent_on_pr` syncs the PR from GitHub (imports it when missing), joins a run of that agent
  that is in progress or starts one, and polls every 3 s. At the wait cap it returns
  `status: running`; read the result later with `get_findings`. A client cancel leaves the run going.
- `get_blast_radius` returns the map of `GET /pulls/:id/blast` (the indexed default branch), in its
  order: callers as `file:line (name)`, at most 50 symbols, `omitted_symbols` counts the rest. A
  degraded map carries a `note`; unknown repo or PR and a PR without stored files are errors.
- Failed, cancelled and review-less runs are errors, never an empty result.

## Environment

| Var | Default | Notes |
|---|---|---|
| `DEVDIGEST_API_URL` | `http://127.0.0.1:3001` | loopback hosts only; anything else stops the server |
| `DEVDIGEST_MCP_WAIT_MS` | `600000` | how long `run_agent_on_pr` waits; keep below `timeout` in `.mcp.json` |

## Testing

`npm test` — hermetic. `npm run inspect` — MCP Inspector CLI (`tools/list` and `list_agents`)
against the running API; non-zero exit on an error. See [`../TESTING.md`](../TESTING.md).
