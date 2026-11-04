# Live instance check

Run before driving a browser. Read-only. Stop and report on any failure rather than driving a half-ready instance.

URL and auth detection, and the `kibana_curl` wrapper that carries `kbn-xsrf` and `x-elastic-internal-origin`, come from the `kibana-api` skill:

```bash
REPO_ROOT="$(git rev-parse --show-toplevel)"
source "$REPO_ROOT/scripts/kibana_api_common.sh"
```

It probes `localhost:5601` only. A Scout stack is on `5620` with Elasticsearch on `9220`; export `KIBANA_URL=http://localhost:5620` before sourcing. If both are up, confirm with the user which one is under test.

## 1. Ready, not just listening

```bash
kibana_curl -s "$KIBANA_URL/api/status" | jq -r '.status.overall.level, .status.overall.summary'
```

`available` is ready. On `degraded`, read `.status.overall.meta.failingPlugins`. A degraded `security` or `taskManager` returns 503 `Request timed out` on writes while the port still answers 200, so a plain port check passes and the work fails later.

Degradation usually comes from Elasticsearch, so check it before touching Kibana again:

```bash
curl -s -u elastic:changeme "http://localhost:9200/_cluster/health" | jq -r '.status, .unassigned_shards'
```

Yellow with no unassigned shards is normal on a single node. Unassigned shards mean system indices are gone; the stack has to be recreated, not restarted.

## 2. One optimizer per checkout

Every `--dev` Kibana writes the same `target/public/bundles` and the same `node_modules/.cache/.rspack-cache`. Neither is keyed by port or plugin set. Two dev instances on one checkout therefore overwrite each other's `kibana.bundle.js` and `chunk-manifest.json` on every rebuild, and the bootstrap renderer hands the browser whichever chunk list it finds. Pages then die during plugin bootstrap with `Cannot read properties of undefined (reading 'call')`, which looks like an application bug and is not one.

A chunk exists only for plugins that ship browser code, so the chunk count must stay below the plugin count:

```bash
kibana_curl -s "$KIBANA_URL/bootstrap.js" | grep -o "chunks/plugin-[A-Za-z_]*\.[0-9a-f]*\.js" | sort -u | wc -l
kibana_curl -s "$KIBANA_URL/api/status" | jq '.status.plugins | length'
```

Chunks at or above plugins means another instance owns the bundle. Stop. Reloading, clearing the cache and rebuilding all fail, because the other optimizer rewrites the files on its next rebuild. The user has to stop one instance, or run the second from a separate worktree. Say which two instances you found.

## 3. Browser wired for WebMCP

Tools a Kibana page registers reach you only if the MCP server launched Chrome with the WebMCP flags:

```
--categoryExperimentalWebmcp --categoryExperimentalThirdParty --chromeArg=--enable-features=WebMCP
```

`list_3p_developer_tools` missing from your tool list means they were not passed. Ask the user to reconfigure and restart the MCP server; there is no workaround from inside a session. The server entry must be the package's bin script, `build/src/bin/chrome-devtools-mcp.js`; its library module at `build/src/index.js` exits silently and surfaces as `MCP error -32000: Connection closed`.

## 4. Logged in

Browser auth is a different realm from `kibana_curl`, which uses HTTP basic and the `__http__` provider. A page needs its own session cookie, and the provider name differs between deployments, so try both:

```js
async () => {
  for (const providerName of ['cloud-basic', 'basic']) {
    const r = await fetch('/internal/security/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'kbn-xsrf': 'skill', 'x-elastic-internal-origin': 'Kibana' },
      body: JSON.stringify({ providerType: 'basic', providerName, currentURL: location.href, params: { username: 'elastic', password: 'changeme' } }),
    });
    if (r.ok) return providerName;
  }
  return null;
}
```

Omitting `x-elastic-internal-origin` returns 400. On a fresh stack Kibana may hold the user on a space or solution-view picker; that is a prompt for the user, not something to click past silently.

## 5. Baseline

`list_console_messages` before acting. Kibana logs a content security policy error about an inline script on every page load, followed by a log line saying it is expected. Record it as baseline and never report it as a finding. Anything already present before you act is baseline too.
