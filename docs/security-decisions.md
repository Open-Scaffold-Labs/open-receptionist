# Security decisions

### DEV-AUTH-01 team allowlist helper, Phase 1 gap (2026-11-16)

- Decision: record the DEV-AUTH-01 Phase 1 gap and add a server-side `OSL_TEAM_EMAILS` helper for a later email magic-link or OTP path. This review app (Open Scaffold Voice, https://openscaffold-voice.vercel.app/) has no staff sign-in, no email OTP or magic-link route, and no `team_reviewer` seeded demo tenant. A one-click demo console is not a substitute for real authentication.
- The helper (`lib/teamAllowlist.mjs`) stays off unless `OSL_DEV_AUTH_ENABLED` is exactly `1`. Any other value, including unset, returns an empty list. This is not a production allowlist and is not mounted on any route in this PR.
- When the flag is on and `OSL_TEAM_EMAILS` is unset, the committed dev/review default is `osl-devauth-test@agentmail.to`, `dale@openscaffoldlabs.com`, and `daleraaen@gmail.com`. An explicit `OSL_TEAM_EMAILS` value replaces that default. Emails are trimmed and lowercased. The list is emails only, never passwords, and is not sent to the browser.
- Do not set `OSL_DEV_AUTH_ENABLED=1` on a live production host. This PR does not change Vercel env values. When a later PR adds the OTP path, enable the flag on the dev/review project only and provision allowlisted users as `team_reviewer` in a seeded demo tenant.
- No new write routes (so no new `zod .strict()` surface). No keys or secrets were added, rotated, or printed.

### MCP-MANIFEST-01: authenticate and restrict CORS on GET /api/agent/mcp (2026-12-03)

- Confirmed issue: `GET /api/agent/mcp` served the static MCP tool manifest with no authentication and `Access-Control-Allow-Origin: *`, in both `server.mjs` and `api/agent/mcp.js`. The live production host (https://openscaffold-voice.vercel.app) returned 200 with ACAO `*` and had no deploy-level protection. The tools are manifest-only (not callable), and no staff session auth is mounted on any route.
- Fix: shared guard in `lib/mcpManifestGuard.mjs`, used by both the local server and the Vercel handler, on this route only. Order: origin check, OPTIONS, bearer auth, method.
  - Requires `Authorization: Bearer <token>` compared with env `MCP_TOKEN` (sha256 both sides, then `crypto.timingSafeEqual`). Cookies, query params, and body fields are never accepted as the token.
  - Fail closed: if `MCP_TOKEN` is unset, empty, or shorter than 24 characters, every request gets 401. The response does not reveal whether a token is configured.
  - CORS: no more `*`. Allowed origins are the built-in `https://openscaffold-voice.vercel.app`, `http://localhost` / `http://127.0.0.1` with an optional numeric port, plus exact origins from `MCP_CORS_ORIGINS` (comma-separated; empty entries and `*` ignored). An allowed origin is reflected exactly with `Vary: Origin`. A present but disallowed origin gets 403. A request with no Origin (server-to-server) is not rejected for origin but still needs the token.
  - OPTIONS preflight needs no token: 204 for an allowed origin, 403 otherwise.
  - After auth, GET and HEAD return the existing manifest unchanged. Other methods get 405 with `Allow: GET, HEAD, OPTIONS`. There is no write body, so no zod schema and no new dependency.
- `lib/teamAllowlist.mjs` (DEV-AUTH-01) is not used for MCP auth and stays off unless `OSL_DEV_AUTH_ENABLED=1`, which must not be set on production.
- Env var names only: `MCP_TOKEN` and `MCP_CORS_ORIGINS`. No env or credential values were set, rotated, or changed in this PR. `MCP_TOKEN` must be provisioned by Dale on the Vercel project before any client can read the manifest in production; until then the route returns 401.
- Attack-harness tests: `tests/mcp-manifest-auth.test.mjs` covers missing, bad, wrong-scheme, and cookie tokens, unset and short `MCP_TOKEN`, foreign and lookalike origins, `*` in the env list, preflight, POST, and HEAD, against both the local server and the Vercel handler, and asserts ACAO is never `*`.
- Approved-by: Dale (t634s2738), CEO ruling Dec 3. PR only, do not merge: `main` auto-deploys to the Vercel project `openscaffold-voice` (https://openscaffold-voice.vercel.app).
