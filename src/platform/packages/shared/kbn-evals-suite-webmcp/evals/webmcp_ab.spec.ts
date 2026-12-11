/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { evaluate, type Evaluator } from '@kbn/evals';
import { tags } from '@kbn/scout';
import { runAgentLoop } from '../src/agent_loop';
import { startDryRun, type DryRun } from '../src/dry_run';
import { openFreshDiscover, readPageState, registeredWebmcpTools } from '../src/discover_page';
import { resetFixture, verifyOracle } from '../src/fixture';
import { McpSession } from '../src/mcp_session';
import { judge } from '../src/oracle';
import {
  MAX_TURNS,
  TASK_BUDGET_MS,
  loadCatalog,
  loadProtocol,
  systemPrompt,
  variants,
  type Arm,
  type Variant,
} from '../src/protocol';
import { formatSummary, summarize, writeSummary, type RunOutput } from '../src/summary';

interface AbInput extends Record<string, unknown> {
  arm: Arm;
  variant: Variant['id'];
  prompt: string;
}

const evaluators: Evaluator[] = [
  {
    name: 'correct',
    kind: 'CODE',
    direction: 'maximize',
    evaluate: async ({ output }) => {
      const o = output as unknown as RunOutput;
      return { score: o.correct ? 1 : 0, explanation: o.reasons.join('; ') || 'oracle satisfied' };
    },
  },
  {
    name: 'charged_elapsed_ms',
    kind: 'CODE',
    direction: 'minimize',
    evaluate: async ({ output }) => ({ score: (output as unknown as RunOutput).chargedMs }),
  },
  {
    name: 'tool_calls',
    kind: 'CODE',
    direction: 'minimize',
    evaluate: async ({ output }) => ({ score: (output as unknown as RunOutput).toolCallCount }),
  },
  {
    name: 'used_webmcp_tool',
    kind: 'CODE',
    direction: 'neutral',
    evaluate: async ({ output }) => ({
      score: (output as unknown as RunOutput).usedWebmcpTool ? 1 : 0,
    }),
  },
];

evaluate.describe('WebMCP Discover tools: A/B, protocol v2', { tag: tags.stateful.classic }, () => {
  evaluate(
    'browser tools alone (A) vs browser tools plus the four WebMCP Discover tools (B)',
    async ({ executorClient, inferenceClient, esClient, kbnClient, config, log, repetitions }) => {
      const protocol = loadProtocol();
      const catalog = loadCatalog();
      if (catalog.version !== protocol.catalogVersion) {
        throw new Error(
          `protocol v${protocol.version} pins catalog v${protocol.catalogVersion}, found v${catalog.version}`
        );
      }
      const kibanaUrl = config.hosts.kibana;
      const auth = { username: config.auth.username, password: config.auth.password };
      const mcp = await new McpSession().start();
      log.info(`chrome-devtools-mcp ready; repetitions=${repetitions}; budget=${TASK_BUDGET_MS}ms`);

      // WEBMCP_DRY_RUN=1: a scripted model behind the FTR LLM proxy stands in for the
      // connector, so the pipeline can be exercised without an LLM. Never for scored runs.
      let dryRun: DryRun | undefined;
      const model =
        process.env.WEBMCP_DRY_RUN === '1'
          ? inferenceClient.bindTo({
              connectorId: (dryRun = await startDryRun({ log, kbnClient, catalog })).connectorId,
            })
          : inferenceClient;
      if (dryRun) log.warning('DRY RUN: scripted policy, results are not evidence for H1');

      try {
        await resetFixture(esClient, catalog);
        await verifyOracle(esClient, catalog);

        // One dataset per variant; arms alternate A, B so repetitions interleave them.
        const datasets = variants(catalog).map((variant) => ({
          name: `webmcp-ab v${protocol.version}: ${variant.id}`,
          description: variant.prompt,
          examples: (['A', 'B'] as Arm[]).map((arm) => ({
            input: { arm, variant: variant.id, prompt: variant.prompt } satisfies AbInput,
            metadata: { arm, variant: variant.id, queryId: variant.queryId ?? null },
          })),
        }));

        const results = await executorClient.runExperiment(
          {
            name: `webmcp-ab-v${protocol.version}`,
            datasets,
            concurrency: 1,
            metadata: {
              protocol: protocol.version,
              catalog: catalog.version,
              armBTools: protocol.armBTools,
              budgetMs: TASK_BUDGET_MS,
              maxTurns: MAX_TURNS,
              dryRun: Boolean(dryRun),
            },
            task: async (example) => {
              const { arm, variant: variantId, prompt } = example.input as AbInput;
              const variant = variants(catalog).find((v) => v.id === variantId)!;
              await resetFixture(esClient, catalog);
              // Setup failures (a hung navigation, an HMR reload mid-way) are recorded as a
              // failed run after one retry rather than aborting the whole experiment.
              let opened: Awaited<ReturnType<typeof openFreshDiscover>> | undefined;
              let setupFailure: string | undefined;
              for (let attempt = 1; attempt <= 2 && !opened; attempt++) {
                try {
                  opened = await openFreshDiscover(mcp, kibanaUrl, auth, catalog);
                  // An arm-B run is only valid against the frozen tool set: a page that
                  // registers more, fewer or different tools is a protocol drift, not a result.
                  if (arm === 'B') {
                    // Registration follows mount by a second or so; wait for the set to settle.
                    const expected = [...protocol.armBTools].sort();
                    let registered: string[] = [];
                    for (let poll = 0; poll < 40; poll++) {
                      registered = [...(await registeredWebmcpTools(mcp, opened.pageId))].sort();
                      if (JSON.stringify(registered) === JSON.stringify(expected)) break;
                      await new Promise((r) => setTimeout(r, 250));
                    }
                    if (JSON.stringify(registered) !== JSON.stringify(expected)) {
                      opened = undefined;
                      throw new Error(
                        `page registers [${registered.join(', ')}], protocol v${
                          protocol.version
                        } expects [${expected.join(', ')}]`
                      );
                    }
                  }
                } catch (error) {
                  setupFailure = `setup attempt ${attempt}: ${
                    error instanceof Error ? error.message : String(error)
                  }`;
                  log.warning(`[${arm}/${variantId}] ${setupFailure}`);
                }
              }
              if (!opened) {
                const failed: RunOutput = {
                  arm,
                  variant: variantId,
                  correct: false,
                  reasons: [setupFailure ?? 'setup failed'],
                  answer: '',
                  elapsedMs: 0,
                  chargedMs: TASK_BUDGET_MS,
                  timedOut: false,
                  failure: setupFailure,
                  toolCallCount: 0,
                  toolNames: [],
                  usedWebmcpTool: false,
                };
                return failed as unknown as Record<string, unknown>;
              }
              const { pageId, start } = opened;
              const loop = await runAgentLoop({
                inferenceClient: model,
                mcp,
                tools: mcp.listTools(arm),
                system: systemPrompt(catalog, kibanaUrl, pageId),
                prompt,
                budgetMs: TASK_BUDGET_MS,
                maxTurns: MAX_TURNS,
              });
              const end = await readPageState(mcp, pageId).catch(() => ({
                path: '',
                esql: undefined,
                tabId: undefined,
              }));
              const verdict =
                loop.timedOut || loop.failure
                  ? { correct: false, reasons: [loop.failure ?? 'timed out'] }
                  : judge(variant, catalog, loop.answer, start, end);
              const output: RunOutput = {
                arm,
                variant: variantId,
                correct: verdict.correct,
                reasons: verdict.reasons,
                answer: loop.answer,
                elapsedMs: loop.elapsedMs,
                chargedMs: verdict.correct ? loop.elapsedMs : TASK_BUDGET_MS,
                timedOut: loop.timedOut,
                failure: loop.failure,
                toolCallCount: loop.toolCalls.length,
                toolNames: loop.toolCalls.map((c) => c.name),
                usedWebmcpTool: loop.toolCalls.some((c) => c.name === 'execute_3p_developer_tool'),
                startTabId: start.tabId,
                endTabId: end.tabId,
                endEsql: end.esql,
              };
              log.info(
                `[${arm}/${variantId}] ${verdict.correct ? 'correct' : 'incorrect'} in ${
                  loop.elapsedMs
                }ms, ${loop.toolCalls.length} tool calls${
                  verdict.reasons.length ? ` — ${verdict.reasons.join('; ')}` : ''
                }`
              );
              return output as unknown as Record<string, unknown>;
            },
          },
          evaluators
        );

        const summary = summarize(results);
        const path = writeSummary(summary);
        log.info(`\n${formatSummary(summary)}\nsummary written to ${path}`);
      } finally {
        await dryRun?.stop();
        await mcp.close();
      }
    }
  );
});
