/*
 * P1 native round-trip probe.
 *
 * Unlike the P0 probe, this script registers nothing itself. It drives Chrome
 * through chrome-devtools-mcp to a Discover page on a dev Kibana that has the
 * webmcp plugin enabled, and checks that the tool Discover registered
 * (`discover_get_experiment_state`) is discovered and executed through the
 * native MCP route, that its envelope matches the headless pipeline's
 * contract, that the target token changes with the query, and that the tool
 * disappears when Discover unmounts and returns when it remounts.
 *
 * Env:
 *   WEBMCP_MCP_ENTRY   pinned chrome-devtools-mcp executable (required)
 *   WEBMCP_OUTPUT      output directory (default: <os tmpdir>/kibana-webmcp-p1; never inside the repo)
 *   WEBMCP_ORIGIN      Kibana origin (default http://localhost:5601)
 *   WEBMCP_SPACE       space id to use; created with solution 'classic' if
 *                      missing (default: use the default space as is)
 */
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { CallToolRequest, CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';

const mcpEntry = process.env.WEBMCP_MCP_ENTRY;
if (!mcpEntry) throw new Error('Set WEBMCP_MCP_ENTRY to the pinned MCP executable');
const origin = process.env.WEBMCP_ORIGIN ?? 'http://localhost:5601';
if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin)) {
  throw new Error('This probe only targets a local Kibana origin');
}
const spaceId = process.env.WEBMCP_SPACE;
const spacePath = spaceId && spaceId !== 'default' ? `/s/${spaceId}` : '';
// Never default to a path inside the repo: the dev optimizer watches plugin
// directories and every log append would trigger an HMR reload of the page
// under test (see RESULTS.md, "Probe lesson").
const outputDirectory = resolve(process.env.WEBMCP_OUTPUT ?? join(tmpdir(), 'kibana-webmcp-p1'));
mkdirSync(outputDirectory, { recursive: true });
const logPath = resolve(outputDirectory, 'results.jsonl');
writeFileSync(logPath, '');
const record = <T>(stage: string, data: T): void => {
  const line = JSON.stringify({ at: new Date().toISOString(), stage, data });
  appendFileSync(logPath, `${line}\n`);
  process.stdout.write(`${line}\n`);
};
const text = (result: CallToolResult) =>
  result.content
    .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
    .map((part) => part.text)
    .join('\n');
/** MCP returns the application envelope as JSON text; parse it or keep the raw text. */
const envelope = (result: CallToolResult): unknown => {
  const raw = text(result);
  const fenced = raw.match(/```json\n([\s\S]*?)\n```/);
  try {
    return JSON.parse(fenced ? fenced[1] : raw);
  } catch {
    return { unparsed: raw };
  }
};

const TOOL = 'discover_get_experiment_state';
const args = [
  mcpEntry,
  '--executablePath=/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '--isolated',
  '--categoryExperimentalWebmcp',
  '--categoryExperimentalThirdParty',
  '--chromeArg=--enable-features=WebMCP',
  '--no-usage-statistics',
  '--no-performance-crux',
];
record('configuration', { node: process.version, args, origin, spaceId: spaceId ?? 'default' });
const transport = new StdioClientTransport({ command: process.execPath, args, stderr: 'pipe' });
transport.stderr?.on('data', (chunk: Buffer) => {
  appendFileSync(resolve(outputDirectory, 'mcp.stderr.log'), chunk);
});
const client = new Client({ name: 'kibana-webmcp-p1', version: '0.0.1' });
const call = async (name: string, parameters: CallToolRequest['params']['arguments'] = {}) => {
  const result = CallToolResultSchema.parse(
    await client.callTool({ name, arguments: parameters }, undefined, { timeout: 60000 })
  );
  record(name, result);
  return result;
};
/**
 * Discover rewrites the URL hash right after mounting (it adds `_tab` and
 * `_g`), which destroys the page's execution context. Any in-page check
 * issued in that window fails with "Execution context was destroyed"; retry
 * a few times instead of treating it as a tool failure.
 */
const callSettled = async (
  name: string,
  parameters: CallToolRequest['params']['arguments'] = {},
  attempts = 6
) => {
  for (let attempt = 1; ; attempt++) {
    const result = await call(name, parameters);
    const destroyed =
      result.isError && /Execution context was destroyed|Cannot find context/.test(text(result));
    if (!destroyed || attempt >= attempts) return result;
    await new Promise((r) => setTimeout(r, 500));
  }
};
/**
 * Wait until the page's own tool list contains (or no longer contains) the
 * tool. Discover remounts its tab view on tab changes, so the registration
 * is disposed and re-created; any call in that gap gets "Tool not found".
 */
const waitForTool = async (pageId: number, present: boolean) => {
  const started = Date.now();
  for (let attempt = 1; attempt <= 80; attempt++) {
    const probe = await callSettled('evaluate_script', {
      pageId,
      function: `async () => {
        const tools = document.modelContext ? await document.modelContext.getTools() : [];
        return { has: tools.some((t) => t.name === ${JSON.stringify(TOOL)}), tools: tools.map(({ name, annotations }) => ({ name, annotations })) };
      }`,
    });
    const view = envelope(probe) as { has?: boolean };
    if (!probe.isError && view.has === present) {
      record('probe.waitForTool', { present, elapsedMs: Date.now() - started });
      return probe;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`tool ${present ? 'did not appear' : 'did not disappear'} in time`);
};
/** Wait until Discover has finished its post-mount URL rewrite. */
const waitForDiscoverSettled = async (pageId: number) => {
  for (let attempt = 1; attempt <= 40; attempt++) {
    const probe = await callSettled('evaluate_script', {
      pageId,
      function:
        '() => ({ hash: location.hash, settled: location.hash.includes("_tab=") && location.hash.includes("_g=") })',
    });
    if (!probe.isError && text(probe).includes('"settled":true')) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Discover URL did not settle');
};

const verification: Record<string, unknown> = {};
const discoverUrl = (esql: string) =>
  `${origin}${spacePath}/app/discover#/?_a=(query:(esql:'${encodeURIComponent(esql)}'))`;

try {
  await client.connect(transport);
  record('mcp.server', client.getServerVersion());

  await call('new_page', { url: `${origin}/login?auth_provider_hint=basic` });
  const pages = await call('list_pages');
  const pageId = Number(
    text(pages)
      .split('\n')
      .find((line) => line.includes(origin))
      ?.match(/^(\d+):/)?.[1]
  );
  if (!Number.isFinite(pageId)) throw new Error('Could not identify the Kibana page');

  // Login with the local dev defaults, then make sure the space exists.
  const login = await call('evaluate_script', {
    pageId,
    function: `async () => {
      const response = await fetch('/internal/security/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'kbn-xsrf': 'webmcp-p1', 'x-elastic-internal-origin': 'Kibana' },
        body: JSON.stringify({ providerType: 'basic', providerName: 'basic', currentURL: location.href, params: { username: 'elastic', password: 'changeme' } }),
      });
      if (!response.ok) throw new Error('Local login failed: ' + response.status);
      const spaceId = ${JSON.stringify(spaceId ?? null)};
      if (!spaceId || spaceId === 'default') return { login: response.status, space: 'default (unchanged)' };
      const existing = await fetch('/api/spaces/space/' + spaceId);
      if (existing.status === 200) return { login: response.status, space: 'existing' };
      const created = await fetch('/api/spaces/space', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'kbn-xsrf': 'webmcp-p1' },
        body: JSON.stringify({ id: spaceId, name: 'WebMCP P1 fixture', solution: 'classic', disabledFeatures: [] }),
      });
      if (created.status !== 200) throw new Error('Space creation failed: ' + created.status);
      return { login: response.status, space: 'created' };
    }`,
  });
  if (login.isError) throw new Error('Login/space setup failed');

  // 1. Discover mounts and registers the tool itself. The probe only observes.
  await call('navigate_page', { pageId, url: discoverUrl('ROW p1 = 1') });
  const ready = await call('wait_for', { pageId, text: ['Discover'], timeout: 60000 });
  if (ready.isError) throw new Error('Discover did not become ready');
  await waitForDiscoverSettled(pageId);
  const browserView = await waitForTool(pageId, true);
  const browser = envelope(browserView) as { tools?: Array<{ name: string }> };
  verification.discoverPath = '/app/discover';
  verification.toolRegisteredByDiscover = Boolean(browser.tools?.some((t) => t.name === TOOL));

  // 2. Native discovery through both MCP categories: expected only in the 3p list.
  const regular = await callSettled('list_webmcp_tools', { pageId });
  const thirdParty = await callSettled('list_3p_developer_tools', { pageId });
  verification.listedInRegularCategory = text(regular).includes(TOOL);
  verification.listedInThirdPartyCategory = text(thirdParty).includes(TOOL);

  // 3. Native execution: success, then an invalid input.
  const ok = await callSettled('execute_3p_developer_tool', {
    pageId,
    toolName: TOOL,
    params: '{}',
  });
  const okEnvelope = envelope(ok) as { ok?: boolean; data?: { target?: string; mode?: string } };
  verification.nativeSuccess = okEnvelope.ok === true && okEnvelope.data?.mode === 'esql';
  verification.firstTarget = okEnvelope.data?.target;

  const bad = await callSettled('execute_3p_developer_tool', {
    pageId,
    toolName: TOOL,
    params: JSON.stringify({ bogus: 1 }),
  });
  const badEnvelope = envelope(bad) as { ok?: boolean; code?: string; effect?: string };
  // The MCP server validates params against the advertised inputSchema before the page is
  // called, so a strict schema is rejected at the transport; the pipeline's own
  // `invalid_input` is only reachable through other routes. Either is a correct rejection.
  verification.invalidInputRejectedByMcp =
    Boolean(bad.isError) && /should NOT have additional properties/.test(text(bad));
  verification.invalidInputRejectedByPipeline =
    badEnvelope.ok === false &&
    badEnvelope.code === 'invalid_input' &&
    badEnvelope.effect === 'none';
  verification.nativeInvalidInput =
    verification.invalidInputRejectedByMcp === true ||
    verification.invalidInputRejectedByPipeline === true;
  verification.invalidInputEchoed = text(bad).includes('bogus');

  // 4. The target token follows the query.
  await call('navigate_page', { pageId, url: discoverUrl('ROW p1 = 2') });
  await call('wait_for', { pageId, text: ['Discover'], timeout: 60000 });
  await waitForDiscoverSettled(pageId);
  await waitForTool(pageId, true);
  const after = await callSettled('execute_3p_developer_tool', {
    pageId,
    toolName: TOOL,
    params: '{}',
  });
  const afterEnvelope = envelope(after) as { ok?: boolean; data?: { target?: string } };
  verification.secondTarget = afterEnvelope.data?.target;
  verification.targetChangedWithQuery =
    Boolean(afterEnvelope.data?.target) && afterEnvelope.data?.target !== okEnvelope.data?.target;

  // 5. Lifecycle: leaving Discover removes the tool; coming back restores it.
  await call('navigate_page', { pageId, url: `${origin}${spacePath}/app/home` });
  await call('wait_for', { pageId, text: ['Home'], timeout: 60000 });
  await waitForTool(pageId, false);
  const gone = await callSettled('list_3p_developer_tools', { pageId });
  verification.removedOnUnmount = !text(gone).includes(TOOL);

  await call('navigate_page', { pageId, url: discoverUrl('ROW p1 = 3') });
  await call('wait_for', { pageId, text: ['Discover'], timeout: 60000 });
  await waitForDiscoverSettled(pageId);
  await waitForTool(pageId, true);
  const back = await callSettled('list_3p_developer_tools', { pageId });
  verification.restoredOnRemount = text(back).includes(TOOL);

  record('probe.finished', { note: 'See verification.json; completion alone is not a pass.' });
} catch (error) {
  record('probe.error', { message: error instanceof Error ? error.message : String(error) });
  process.exitCode = 1;
} finally {
  writeFileSync(
    resolve(outputDirectory, 'verification.json'),
    JSON.stringify(verification, null, 2)
  );
  await client.close();
}
