import { createServer } from 'node:http';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';

const mcpEntry = process.env.WEBMCP_MCP_ENTRY;
if (!mcpEntry) throw new Error('Set WEBMCP_MCP_ENTRY to the pinned MCP executable');
const outputDirectory = resolve(
  process.env.WEBMCP_OUTPUT ?? 'src/platform/plugins/shared/webmcp/research/p0/browser_baseline'
);
mkdirSync(outputDirectory, { recursive: true });
const logPath = resolve(outputDirectory, 'results.jsonl');
writeFileSync(logPath, '');
const record = <T>(stage: string, data: T): void => {
  const line = JSON.stringify({ at: new Date().toISOString(), stage, data });
  appendFileSync(logPath, `${line}\n`);
  process.stdout.write(`${line}\n`);
};

const server = createServer((_request, response) => {
  response.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
  response.end('<!doctype html><title>WebMCP P0 synthetic probe</title><h1>WebMCP P0</h1>');
});
await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
const address = server.address();
if (!address || typeof address === 'string') throw new Error('No local probe address');
const url = process.env.WEBMCP_TARGET_URL ?? `http://127.0.0.1:${address.port}/`;
const existingKibana = process.env.WEBMCP_EXISTING_KIBANA === '1';
const isolatedKibana = process.env.WEBMCP_LOCAL_KIBANA_LOGIN === '1';
const initialUrl =
  existingKibana || isolatedKibana ? new URL('/login?auth_provider_hint=basic', url).href : url;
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
record('configuration', { node: process.version, args, url, initialUrl, outputDirectory });
const transport = new StdioClientTransport({ command: process.execPath, args, stderr: 'pipe' });
transport.stderr?.on('data', (chunk: Buffer) => {
  appendFileSync(resolve(outputDirectory, 'mcp.stderr.log'), chunk);
});
const client = new Client({ name: 'kibana-webmcp-p0', version: '0.0.1' });
const call = async (name: string, parameters: CallToolRequest['params']['arguments'] = {}) => {
  const result = CallToolResultSchema.parse(
    await client.callTool({ name, arguments: parameters }, undefined, { timeout: 45000 })
  );
  record(name, result);
  return result;
};

try {
  await client.connect(transport);
  record('mcp.server', client.getServerVersion());
  const catalog = await client.listTools();
  record(
    'mcp.catalog',
    catalog.tools.filter(({ name }) =>
      /webmcp|3p_developer|evaluate_script|new_page|navigate_page|list_pages/.test(name)
    )
  );
  await call('new_page', { url: initialUrl });
  const pages = await call('list_pages');
  const pageText = pages.content
    .filter((part) => part.type === 'text')
    .map((part) => part.text)
    .join('\n');
  const pageId = Number(
    pageText
      .split('\n')
      .find((line) => line.includes(new URL(url).origin))
      ?.match(/^(\d+):/)?.[1]
  );
  if (!Number.isFinite(pageId)) throw new Error('Could not identify the probe page');
  if (existingKibana || isolatedKibana) {
    const expectedOrigin = existingKibana ? 'http://localhost:5601' : 'http://127.0.0.1:15601';
    if (new URL(url).origin !== expectedOrigin)
      throw new Error('Login setup is restricted to the verified local Kibana origin');
    const setupBody = existingKibana
      ? `const spacesResponse = await fetch('/api/spaces/space');
         if (!spacesResponse.ok) throw new Error('Could not read existing spaces: ' + spacesResponse.status);
         const spaces = await spacesResponse.json();
         const space = spaces.find((candidate) => candidate.solution) ?? spaces.find((candidate) => candidate.id !== 'default') ?? spaces.find((candidate) => candidate.id === 'default');
         if (!space) throw new Error('No accessible existing space');
         return { setup: 'existing_instance_login_readonly_space_selection', status: response.status, spaceId: space.id };`
      : `const existing = await fetch('/api/spaces/space/webmcp-p0');
         let spaceStatus = existing.status;
         if (existing.status === 404) {
           const created = await fetch('/api/spaces/space', {
             method: 'POST',
             headers: { 'Content-Type': 'application/json', 'kbn-xsrf': 'webmcp-p0' },
             body: JSON.stringify({ id: 'webmcp-p0', name: 'WebMCP P0 disposable fixture', disabledFeatures: [] }),
           });
           spaceStatus = created.status;
         }
         if (spaceStatus !== 200) throw new Error('Disposable experiment space setup failed: ' + spaceStatus);
         return { setup: 'disposable_local_login_and_space', status: response.status, spaceStatus, spaceId: 'webmcp-p0' };`;
    const login = await call('evaluate_script', {
      pageId,
      function: `async () => {
        const response = await fetch('/internal/security/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'kbn-xsrf': 'webmcp-p0', 'x-elastic-internal-origin': 'Kibana' },
          body: JSON.stringify({ providerType: 'basic', providerName: 'basic', currentURL: location.href, params: { username: 'elastic', password: 'changeme' } }),
        });
        if (!response.ok) throw new Error('Disposable local login failed: ' + response.status);
        ${setupBody}
      }`,
    });
    if (login.isError)
      throw new Error('Login setup failed; do not continue on an authentication redirect');
    const loginText = login.content
      .filter((part) => part.type === 'text')
      .map((part) => part.text)
      .join('\n');
    const spaceId = loginText.match(/"spaceId":"([a-z0-9_-]+)"/)?.[1];
    if (!spaceId) throw new Error('Could not identify the selected space');
    const spacePath = spaceId === 'default' ? '' : `/s/${spaceId}`;
    await call('navigate_page', {
      pageId,
      url: `${expectedOrigin}${spacePath}/app/discover?auth_provider_hint=basic#/?_a=(query:(esql:'ROW%20p0%20%3D%201'))`,
    });
    const ready = await call('wait_for', { pageId, text: ['Discover'], timeout: 30000 });
    if (ready.isError) throw new Error('Discover did not become ready');
  }
  const registration = await call('evaluate_script', {
    pageId,
    function: `async () => {
      const context = document.modelContext;
      const documentResponse = await fetch(location.pathname + location.search);
      const observation = {
        origin: location.origin,
        title: document.title,
        pagePath: location.pathname,
        secure: isSecureContext,
        userAgent: navigator.userAgent,
        supported: Boolean(context),
        members: context ? Object.getOwnPropertyNames(Object.getPrototypeOf(context)) : [],
        toolsPolicy: document.permissionsPolicy?.allowsFeature('tools') ?? document.featurePolicy?.allowsFeature('tools') ?? null,
        documentResponse: {
          status: documentResponse.status,
          redirected: documentResponse.redirected,
          pathMatches: new URL(documentResponse.url).pathname === location.pathname,
          permissionsPolicy: documentResponse.headers.get('permissions-policy'),
          contentSecurityPolicy: documentResponse.headers.get('content-security-policy'),
        },
      };
      if (!context) throw new Error('WebMCP API unavailable on probe page');
      const controller = new AbortController();
      window.__webmcpP0Fixture = { controller };
      for (const debugging of [false, true]) {
        await context.registerTool({
          name: debugging ? 'webmcp_p0_debug' : 'webmcp_p0_read',
          description: 'Read a synthetic P0 marker. No application data or effects.',
          inputSchema: { type: 'object', properties: { mode: { type: 'string', enum: ['success', 'failure', 'throw'] } }, additionalProperties: false },
          annotations: { readOnlyHint: true, consequentialHint: false, untrustedContentHint: false, debugging },
          execute: async ({ mode = 'success' }) => {
            if (mode === 'throw') throw new Error('P0_AUTHORED_EXCEPTION');
            if (mode === 'failure') return { ok: false, code: 'P0_AUTHORED_FAILURE', effect: 'none' };
            return { ok: true, marker: 'synthetic_p0', nested: { count: 1 } };
          },
        }, { signal: controller.signal });
      }
      return { ...observation, tools: (await context.getTools()).map(({ name, annotations }) => ({ name, annotations })) };
    }`,
  });
  if (registration.isError) throw new Error('Native registration failed');
  await call('list_webmcp_tools', { pageId });
  await call('list_3p_developer_tools', { pageId });
  for (const mode of ['success', 'failure', 'throw']) {
    await call('execute_webmcp_tool', {
      pageId,
      toolName: 'webmcp_p0_read',
      input: JSON.stringify({ mode }),
    });
    await call('execute_3p_developer_tool', {
      pageId,
      toolName: 'webmcp_p0_debug',
      params: JSON.stringify({ mode }),
    });
  }
  await call('evaluate_script', {
    pageId,
    function: `async () => {
      const fixture = window.__webmcpP0Fixture;
      fixture.runs = {};
      for (const debugging of [false, true]) {
        const name = debugging ? 'webmcp_p0_slow_debug' : 'webmcp_p0_slow';
        await document.modelContext.registerTool({
          name,
          description: 'Wait one second on synthetic data to observe cancellation.',
          inputSchema: { type: 'object', properties: {}, additionalProperties: false },
          annotations: { readOnlyHint: true, debugging },
          execute: async (_input, { signal }) => {
            const state = fixture.runs[name] = { started: true, aborted: false, completed: false };
            await new Promise((resolveWait, rejectWait) => {
              const timer = setTimeout(resolveWait, 1000);
              signal.addEventListener('abort', () => {
                state.aborted = true;
                clearTimeout(timer);
                rejectWait(new Error('P0_ABORT_OBSERVED'));
              }, { once: true });
              if (signal.aborted) {
                state.aborted = true;
                clearTimeout(timer);
                rejectWait(new Error('P0_PRE_ABORT_OBSERVED'));
              }
            });
            state.completed = true;
            return { ok: true, ...state };
          },
        }, { signal: fixture.controller.signal });
      }
      return { registered: true };
    }`,
  });
  await call('list_webmcp_tools', { pageId });
  await call('list_3p_developer_tools', { pageId });
  for (const debugging of [false, true]) {
    const cancellation = new AbortController();
    const timer = setTimeout(() => cancellation.abort(), 150);
    const started = Date.now();
    try {
      const result = await client.callTool(
        {
          name: debugging ? 'execute_3p_developer_tool' : 'execute_webmcp_tool',
          arguments: { pageId, toolName: debugging ? 'webmcp_p0_slow_debug' : 'webmcp_p0_slow' },
        },
        undefined,
        { timeout: 5000, signal: cancellation.signal }
      );
      record('protocol.cancellation.result', {
        debugging,
        elapsedMs: Date.now() - started,
        result,
      });
    } catch (error) {
      record('protocol.cancellation.error', {
        debugging,
        elapsedMs: Date.now() - started,
        message: error instanceof Error ? error.message : String(error),
      });
    } finally {
      clearTimeout(timer);
    }
    await call('evaluate_script', {
      pageId,
      function: '() => JSON.parse(JSON.stringify(window.__webmcpP0Fixture.runs))',
    });
  }
  await call('evaluate_script', {
    pageId,
    function: `async () => {
      const tool = (await document.modelContext.getTools()).find(({ name }) => name === 'webmcp_p0_slow');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 150);
      try {
        const result = await document.modelContext.executeTool(tool, {}, { signal: controller.signal });
        return { route: 'browser_direct_control', result, state: window.__webmcpP0Fixture.runs.webmcp_p0_slow };
      } catch (error) {
        return { route: 'browser_direct_control', error: error.name, state: window.__webmcpP0Fixture.runs.webmcp_p0_slow };
      } finally { clearTimeout(timer); }
    }`,
  });
  await call('evaluate_script', {
    pageId,
    function:
      'async () => { await new Promise((resolveWait) => setTimeout(resolveWait, 1200)); return { route: "browser_direct_after_settle", runs: window.__webmcpP0Fixture.runs }; }',
  });
  await call('evaluate_script', {
    pageId,
    function:
      '() => { window.__webmcpP0Fixture?.controller.abort(); delete window.__webmcpP0Fixture; return { disposed: true }; }',
  });
  await call('list_webmcp_tools', { pageId });
  await call('list_3p_developer_tools', { pageId });
  await call('evaluate_script', {
    pageId,
    function: `async () => {
      await document.modelContext.registerTool({
        name: 'webmcp_p0_read',
        description: 'A replacement registration after disposal.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        annotations: { readOnlyHint: true },
        execute: () => ({ ok: true, generation: 2 }),
      });
      await document.modelContext.registerTool({
        name: 'webmcp_p0_navigate',
        description: 'Navigate only this isolated probe page to test context loss.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        execute: () => { location.assign(location.origin + location.pathname + '?webmcp_p0=after'); },
      });
      return { replacementRegistered: true };
    }`,
  });
  await call('list_webmcp_tools', { pageId });
  await call('execute_webmcp_tool', { pageId, toolName: 'webmcp_p0_read' });
  await call('execute_webmcp_tool', { pageId, toolName: 'webmcp_p0_navigate' });
  await call('evaluate_script', {
    pageId,
    function:
      '() => ({ origin: location.origin, afterNavigation: location.search.includes("webmcp_p0=after"), tools: Boolean(document.modelContext), fixtureGone: !window.__webmcpP0Fixture })',
  });
  await call('list_webmcp_tools', { pageId });
  record('probe.finished', {
    note: 'Read recorded results; completion of the script is not an assertion that native tools passed.',
  });
} catch (error) {
  record('probe.error', { message: error instanceof Error ? error.message : String(error) });
  process.exitCode = 1;
} finally {
  await client.close();
  await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
}
