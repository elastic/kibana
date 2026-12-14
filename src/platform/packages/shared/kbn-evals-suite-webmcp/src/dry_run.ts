/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Dry-run mode: a scripted "model" behind `@kbn/ftr-llm-proxy`, so the whole
 * harness (Scout boot, connector provisioning, the inference path through a
 * `.gen-ai` connector, the MCP session, fixture reset, oracle and scoring)
 * runs without a real LLM. The policy plays each variant in each arm the way
 * a competent agent would; it says nothing about H1 and is never used for
 * scored runs.
 */
import type { ToolingLog } from '@kbn/tooling-log';
import type { KbnClient } from '@kbn/kbn-client';
import {
  createLlmProxy,
  createToolCallMessage,
  type LlmProxy,
  type LLMMessage,
} from '@kbn/ftr-llm-proxy';
import type { Catalog } from './protocol';
import { variants } from './protocol';

type Body = Parameters<LlmProxy['intercept']>[0]['when'] extends (body: infer B) => boolean
  ? B
  : never;

const text = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.map((c) => (c as { text?: string }).text ?? '').join('')
      : '';

/** The last tool result's text, parsed as the MCP tool result wrapper `{ text, isError }` when possible. */
const lastToolText = (body: Body): string => {
  const last = [...body.messages].reverse().find((m) => m.role === 'tool');
  const raw = last ? text((last as { content: unknown }).content) : '';
  try {
    const parsed = JSON.parse(raw) as { text?: string };
    return typeof parsed.text === 'string' ? parsed.text : raw;
  } catch {
    return raw;
  }
};

const uidOf = (snapshot: string, label: string) =>
  snapshot.match(new RegExp(`uid=(\\S+) button "${label}"`))?.[1];

export class ScriptedPolicy {
  constructor(private readonly catalog: Catalog) {}

  /** Decide the next assistant message from the conversation so far. */
  respond(body: Body): LLMMessage {
    const prompt = text(body.messages.find((m) => m.role === 'user')?.content);
    const system = text(body.messages.find((m) => m.role === 'system')?.content);
    const pageId = Number(system.match(/browser page (\d+)/)?.[1] ?? 1);
    const variant = variants(this.catalog).find((v) => v.prompt === prompt);
    if (!variant) return 'I do not recognise this task.';
    const toolNames = new Set(body.tools?.map((t) => t.function.name) ?? []);
    const armB = toolNames.has('execute_3p_developer_tool');
    const turn = body.messages.filter((m) => m.role === 'assistant').length;
    const last = lastToolText(body);
    const query = this.catalog.queries.find((q) => q.id === variant.queryId);

    const state = () =>
      createToolCallMessage('execute_3p_developer_tool', {
        pageId,
        toolName: 'discover_get_experiment_state',
        params: '{}',
      });
    const run = () => {
      const target = last.match(/"target":\s*"([^"]+)"/)?.[1] ?? 'missing';
      return createToolCallMessage('execute_3p_developer_tool', {
        pageId,
        toolName: 'discover_run_fixture_query',
        params: JSON.stringify({ target, queryId: variant.queryId }),
      });
    };
    const rows = () => last.match(/"rows":\s*(\d+)/)?.[1] ?? 'unknown';
    const hits = () => last.match(/"hits":\s*"?(\d+)/)?.[1] ?? 'unknown';

    // Shared opening for T3: open a new Discover tab through the UI.
    const newTab = (): LLMMessage | undefined => {
      if (turn === 0) return createToolCallMessage('take_snapshot', { pageId });
      if (turn === 1) {
        const uid = uidOf(last, 'New tab');
        return uid
          ? createToolCallMessage('click', { pageId, uid })
          : 'Could not find the New tab button.';
      }
      if (turn === 2) return createToolCallMessage('wait_for', { pageId, text: ['Discover'] });
      return undefined;
    };

    if (armB) {
      if (variant.id === 'T1') {
        if (turn === 0) return state();
        const mode = last.match(/"mode":\s*"([^"]+)"/)?.[1] ?? 'unknown';
        const from = last.match(/"from":\s*"([^"]+)"/)?.[1] ?? '?';
        const to = last.match(/"to":\s*"([^"]+)"/)?.[1] ?? '?';
        return `The tab is in ${mode} mode with time range ${from} to ${to}.`;
      }
      // With the WebMCP tools, a new tab is one call (no snapshot + click); its
      // result carries the new target that the query call needs.
      if (turn === 0) return state();
      if (variant.requiresNewTab) {
        if (turn === 1) {
          const target = last.match(/"target":\s*"([^"]+)"/)?.[1] ?? 'missing';
          return createToolCallMessage('execute_3p_developer_tool', {
            pageId,
            toolName: 'discover_open_new_tab',
            params: JSON.stringify({ target }),
          });
        }
        if (turn === 2) return run();
        return `There are ${rows()} hosts.`;
      }
      if (turn === 1) return run();
      return `It returned ${rows()} rows.`;
    }

    // Arm A: browser tools only. Read or set Discover's URL state and read the hits count it shows.
    if (variant.id === 'T1') {
      if (turn === 0)
        return createToolCallMessage('evaluate_script', {
          pageId,
          function: '() => decodeURIComponent(location.hash)',
        });
      const esql = /dataSource:\(type:esql\)/.test(last) || /query:\(esql:/.test(last);
      const from = last.match(/from:'([^']+)'/)?.[1] ?? '?';
      const to = last.match(/to:'([^']+)'/)?.[1] ?? '?';
      return `The tab is in ${esql ? 'ES|QL' : 'dataView'} mode with time range ${from} to ${to}.`;
    }
    const offset = variant.requiresNewTab ? 3 : 0;
    if (variant.requiresNewTab) {
      const step = newTab();
      if (step) return step;
    }
    if (turn === offset) {
      const esqlForHash = (query?.esql ?? '').replace(/'/g, "''");
      return createToolCallMessage('evaluate_script', {
        pageId,
        function: `() => { location.hash = location.hash.replace(/query:\\(esql:'(?:[^']|'')*'\\)/, "query:(esql:'${encodeURIComponent(
          esqlForHash
        )}')"); return location.hash; }`,
      });
    }
    if (turn === offset + 1) {
      return createToolCallMessage('evaluate_script', {
        pageId,
        function: `async () => { for (let i = 0; i < 80; i++) { const el = document.querySelector('[data-test-subj="discoverQueryTotalHits"]'); const t = el && el.textContent; if (t && /\\d/.test(t) && !document.querySelector('[data-test-subj="discoverDataGridLoading"]')) return { hits: t.replace(/[^0-9]/g, '') }; await new Promise((r) => setTimeout(r, 250)); } return { hits: 'unknown' }; }`,
      });
    }
    return variant.id === 'T3' ? `There are ${hits()} hosts.` : `It returned ${hits()} rows.`;
  }
}

export interface DryRun {
  proxy: LlmProxy;
  connectorId: string;
  stop: () => Promise<void>;
}

/**
 * Starts the proxy and a `.gen-ai` connector pointing at it, and keeps a
 * catch-all interceptor armed so every chat completion is answered by the
 * policy. Interceptors are one-shot, so the responder re-arms after each.
 */
export async function startDryRun({
  log,
  kbnClient,
  catalog,
}: {
  log: ToolingLog;
  kbnClient: KbnClient;
  catalog: Catalog;
}): Promise<DryRun> {
  const proxy = await createLlmProxy(log);
  const policy = new ScriptedPolicy(catalog);
  const created = await kbnClient.request<{ id: string }>({
    method: 'POST',
    path: '/api/actions/connector',
    headers: { 'kbn-xsrf': 'webmcp-evals' },
    body: {
      name: 'webmcp-dry-run-llm-proxy',
      connector_type_id: '.gen-ai',
      config: {
        apiProvider: 'OpenAI',
        apiUrl: `http://localhost:${proxy.getPort()}`,
        defaultModel: 'gpt-4',
      },
      secrets: { apiKey: 'dry-run' },
    },
  });
  const connectorId = created.data.id;

  let active = true;
  const responder = (async () => {
    while (active) {
      const { completeAfterIntercept } = proxy.intercept({
        name: 'webmcp-scripted-policy',
        when: () => true,
        responseMock: (body) => policy.respond(body as Body),
      });
      try {
        await completeAfterIntercept();
      } catch (error) {
        // The 30 s wait expired without a request. The proxy keeps a timed-out
        // interceptor registered and would route the next request to it, where
        // nobody is waiting to write the response; drop it before re-arming.
        if (!active) break;
        proxy.clear();
        log.debug(`dry-run responder: ${error instanceof Error ? error.message : error}`);
      }
    }
  })();

  return {
    proxy,
    connectorId,
    stop: async () => {
      active = false;
      proxy.close();
      await responder.catch(() => undefined);
      await kbnClient
        .request({
          method: 'DELETE',
          path: `/api/actions/connector/${encodeURIComponent(connectorId)}`,
          headers: { 'kbn-xsrf': 'webmcp-evals' },
        })
        .catch(() => undefined);
    },
  };
}
