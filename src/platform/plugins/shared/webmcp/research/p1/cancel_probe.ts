/*
 * G0 cancellation probe (R6).
 *
 * Question: when a CDP client cancels an in-flight WebMCP invocation
 * (`WebMCP.cancelInvocation`), does the page see it — on the handler's
 * `signal` and/or as a `toolcancel` event on `document.modelContext`?
 *
 * P0 showed chrome-devtools-mcp never forwards MCP request cancellation
 * (it calls `tool.execute(input)` without a signal). Puppeteer's
 * `WebMCPTool.execute(input, { signal })` does call `cancelInvocation`, so
 * this probe drives Puppeteer directly to isolate the browser's behaviour
 * from the MCP server's omission.
 *
 * Env:
 *   WEBMCP_OUTPUT  output dir (default <os tmpdir>/kibana-webmcp-cancel; never inside the repo)
 *   WEBMCP_CHROME  Chrome executable (default: the macOS Google Chrome app)
 */
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import puppeteer from 'puppeteer';

const outputDirectory = resolve(
  process.env.WEBMCP_OUTPUT ?? join(tmpdir(), 'kibana-webmcp-cancel')
);
mkdirSync(outputDirectory, { recursive: true });
const executablePath =
  process.env.WEBMCP_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const server = createServer((_request, response) => {
  response.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
  response.end('<!doctype html><title>WebMCP cancel probe</title><h1>cancel probe</h1>');
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const address = server.address();
if (!address || typeof address === 'string') throw new Error('no loopback address');
const url = `http://127.0.0.1:${address.port}/`;

const record: Record<string, unknown> = { executablePath };
const browser = await puppeteer.launch({
  executablePath,
  headless: true,
  args: ['--enable-features=WebMCP'],
});
try {
  record.browserVersion = await browser.version();
  const page = await browser.newPage();
  await page.goto(url);

  // Register a slow tool that records what it observes. `toolcancel` is
  // listened for on the context as well, to learn whether the event fires.
  await page.evaluate(() => {
    const w = window as unknown as {
      __probe: { handler: Record<string, unknown>; events: string[] };
    };
    w.__probe = { handler: {}, events: [] };
    const context = (document as unknown as { modelContext?: any }).modelContext;
    if (!context) throw new Error('WebMCP API unavailable');
    for (const type of ['toolcancel', 'toolchange', 'toolactivated']) {
      context.addEventListener(type, (event: Event) => {
        w.__probe.events.push(`${type}:${JSON.stringify(Object.getOwnPropertyNames(event))}`);
      });
    }
    return context.registerTool({
      name: 'cancel_probe_slow',
      description: 'Waits 5s; records whether its signal aborts.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      annotations: { readOnlyHint: true, debugging: true },
      execute: async (_input: unknown, { signal }: { signal: AbortSignal }) => {
        const state = (w.__probe.handler = {
          started: true,
          signalAbortedAtStart: signal.aborted,
          aborted: false,
          abortReason: undefined as unknown,
          completed: false,
        });
        await new Promise<void>((resolveWait, rejectWait) => {
          const timer = setTimeout(resolveWait, 5000);
          signal.addEventListener(
            'abort',
            () => {
              state.aborted = true;
              state.abortReason = String(signal.reason);
              clearTimeout(timer);
              rejectWait(new Error('ABORT_OBSERVED'));
            },
            { once: true }
          );
        });
        state.completed = true;
        return { ok: true };
      },
    });
  });

  // Wait for Puppeteer's CDP-fed view to see the tool.
  const deadline = Date.now() + 10000;
  let tool = page.webmcp.tools().find((t) => t.name === 'cancel_probe_slow');
  while (!tool && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100));
    tool = page.webmcp.tools().find((t) => t.name === 'cancel_probe_slow');
  }
  if (!tool) throw new Error('Puppeteer never saw the tool');
  record.toolSeenByCdp = { name: tool.name, annotations: tool.annotations };

  // Invoke, cancel after 200 ms, and see what the browser reports.
  const controller = new AbortController();
  const started = Date.now();
  setTimeout(() => controller.abort(), 200);
  const response = await tool.execute({}, { signal: controller.signal });
  record.cdpResponse = {
    elapsedMs: Date.now() - started,
    status: response.status,
    output: response.output,
    errorText: response.errorText,
    exception: response.exception,
  };

  await new Promise((r) => setTimeout(r, 300));
  record.pageView = await page.evaluate(() => (window as unknown as { __probe: unknown }).__probe);

  // Control: a run that is not cancelled completes.
  const controlStarted = Date.now();
  const control = await tool.execute({});
  record.control = { elapsedMs: Date.now() - controlStarted, status: control.status };
  record.pageViewAfterControl = await page.evaluate(
    () => (window as unknown as { __probe: { handler: unknown } }).__probe.handler
  );
} catch (error) {
  record.error = error instanceof Error ? error.message : String(error);
  process.exitCode = 1;
} finally {
  await browser.close();
  await new Promise<void>((r) => server.close(() => r()));
  writeFileSync(resolve(outputDirectory, 'cancel_probe.json'), JSON.stringify(record, null, 2));
  process.stdout.write(JSON.stringify(record, null, 2) + '\n');
}
