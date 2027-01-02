/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client as EsClient } from '@elastic/elasticsearch';
import type { HttpHandler } from '@kbn/core/public';
import type { ToolingLog } from '@kbn/tooling-log';
import type { Evaluator } from '@kbn/evals';
import { DIAGNOSE_STEP_ID, RULE_TUNING_INVESTIGATE_TOOL_ID } from '../constants';
import type { AgentBuilderCatalog } from '../agent_builder_catalog';
import { readAgentBuilderCatalog } from '../agent_builder_catalog';
import type { RuleTuningVerdict } from '../workflow_task';
import { unmeasuredResult } from '../evaluators';

const TOOL_KIND = 'attributes.elastic.inference.span.kind == "TOOL"';

interface EsqlResponse {
  columns: Array<{ name: string; type: string }>;
  values: Array<Array<number | string | null>>;
  is_partial?: boolean;
}

/**
 * Tool Routing (trace-based, direction: maximize).
 *
 * Same approach as `kbn-evals-suite-detection-watch-rule-creation`, adapted to the tuning review's investigate path: the review's
 * `diagnose_rule` step is instructed to retrieve the harvested false positives
 * with the `investigate-rule.get_alerts_by_ids` tool (tuning_review.yaml),
 * so a model that diagnoses from the prompt alone — plausible prose with no
 * investigation behind it — never invokes it. This evaluator scores 1 when at
 * least one successful TOOL span of that tool is found for the run. A run whose
 * recorded calls of it all failed (span status `Error`) is left unscored, never 0.
 * A call rejected for invalid arguments never starts the tool and leaves no span,
 * so a run with only such calls scores 0: that is the model's mistake.
 *
 * Span lookup is two-stage:
 *  1. workflow trace id — direct join when agent spans share the review
 *     execution's root span;
 *  2. the diagnose step's persisted `conversation_id` via
 *     `gen_ai.conversation.id` — Agent Builder conversations can fork their own
 *     root trace (`create-conversation: true` on the step), which leaves stage 1
 *     with zero TOOL spans (seen in the sibling suite, whose step forks the
 *     same way).
 *
 * No call to the graded tool across BOTH stages is a 0 only when the run itself
 * is indexed: a join reaches the finished agent run (its `invoke_agent` CHAIN
 * span, which ends after every tool call) and its model calls, and a recount
 * after that still finds no such call, whether or not other TOOL spans exist.
 * Otherwise the run is scored N/A rather than a false 0 (STATS COUNT(*) always
 * returns a row — an unmeasured trace otherwise reads as a confident zero), as
 * it is when any lookup fails. A partial tool count without a successful call is
 * a failed lookup; a partial count that contains one still scores 1.
 *
 * Two further ways a 0 would be dishonest, both reported as N/A instead:
 *  - the stack's Agent Builder catalog does not carry the graded tool (or its
 *    skill), so the review could not call it at all — an environment defect,
 *    read from `/api/agent_builder/skills` via `readAgentBuilderCatalog`;
 *  - the graded tool was not called *and* the catalog could not be read, so it
 *    is unknown whether the review could have called it.
 *
 * Span identity for skill tools, measured on a 105-cell run with
 * 244 `custom` tool spans: every tool call is exported twice — once under
 * `data_stream.dataset: agent_builder.otel`, where tool ids outside
 * AGENT_BUILDER_BUILTIN_TOOLS are anonymized to `custom`, and once under
 * `generic.otel`, where the real id is kept. The 244 `custom` spans are exactly
 * the six non-allow-listed tools of that run (`security.find_rules`,
 * `security.discover_rule_tags`, `natural_language_search`, `list_tools`,
 * `list_skills`, `relevance_search`), each also present raw in `generic.otel`.
 * So a `FROM traces-*` predicate on `attributes.gen_ai.tool.name` DOES see a
 * skill tool's real id — do NOT narrow this query to `agent_builder.otel`, and
 * do not "fix" a 0 by adding tool ids to the platform allow-list.
 */
/**
 * The diagnose step's Agent Builder conversation id, when the step persisted one
 * (`create-conversation: true` in tuning_review.yaml). Exported so the
 * suite's setup probe joins spans exactly the way the evaluator does — a probe
 * that proves reachability on a different key would arm the evaluators
 * dishonestly.
 */
export const extractConversationId = (
  output: RuleTuningVerdict | undefined
): string | undefined => {
  const diagnose = (output?.stepExecutions ?? []).find(
    (s) => s.stepId === DIAGNOSE_STEP_ID && s.output != null
  );
  const id = (diagnose?.output as { conversation_id?: unknown } | null)?.conversation_id;
  return typeof id === 'string' ? id : undefined;
};

/** Join clauses tried, in order, to reach a run's agent tool spans. */
export const toolSpanJoinClauses = ({
  traceId,
  conversationId,
}: {
  traceId?: string;
  conversationId?: string;
}): Array<{ name: string; where: string }> => [
  ...(traceId ? [{ name: 'workflow trace id', where: `trace.id == "${traceId}"` }] : []),
  ...(conversationId
    ? [
        {
          name: 'gen_ai.conversation.id',
          where: `attributes.gen_ai.conversation.id == "${conversationId}"`,
        },
      ]
    : []),
];

/** One wait, long enough for an index refresh and a trailing export batch. */
const RECOUNT_DELAY_MS = 5_000;

export function createToolRoutingEvaluator({
  traceEsClient,
  log,
  fetch,
  recountDelayMs = RECOUNT_DELAY_MS,
}: {
  traceEsClient: EsClient;
  log: ToolingLog;
  /**
   * Kibana HTTP handler, used to read the stack's Agent Builder catalog so a 0
   * can be told apart from "the graded tool does not exist here" (UNMEASURED).
   * Without it, a run that never called the graded tool is N/A, not 0.
   */
  fetch?: HttpHandler;
  recountDelayMs?: number;
}): Evaluator {
  let catalogPromise: Promise<AgentBuilderCatalog | undefined> | undefined;
  /**
   * The catalog is a property of the stack, so a readable one is kept for the run. An unreadable
   * one is read again for the next example: keeping it would turn every later real 0 into N/A.
   */
  const readCatalog = async (): Promise<AgentBuilderCatalog | undefined> => {
    if (!fetch) return undefined;
    catalogPromise ??= readAgentBuilderCatalog({ fetch, log }).then(
      (catalog) => {
        if (!catalog.readable) catalogPromise = undefined;
        return catalog;
      },
      (error) => {
        catalogPromise = undefined;
        log.debug(
          `catalog probe failed: ${error instanceof Error ? error.message : String(error)}`
        );
        return undefined;
      }
    );
    return catalogPromise;
  };

  const countToolSpans = async (
    where: string
  ): Promise<{ total: number; required: number; failed: number } | undefined> => {
    const gradedCall = `attributes.gen_ai.tool.name == "${RULE_TUNING_INVESTIGATE_TOOL_ID}"`;
    const response = (await traceEsClient.esql.query({
      // A failed call is read from the span status: `error.type` is unmapped, which fails the
      // query, on an index where no span ever failed.
      query: `FROM traces-*\n| WHERE ${where} AND ${TOOL_KIND}\n| STATS tool_calls = COUNT(*),\n  required_tool_calls = COUNT(CASE(${gradedCall}, 1, NULL)),\n  failed_tool_calls = COUNT(CASE(${gradedCall} AND status.code == "Error", 1, NULL))`,
    })) as unknown as EsqlResponse;
    const row = response.values?.[0];
    const totalIdx = response.columns.findIndex((c) => c.name === 'tool_calls');
    const reqIdx = response.columns.findIndex((c) => c.name === 'required_tool_calls');
    const failedIdx = response.columns.findIndex((c) => c.name === 'failed_tool_calls');
    // A partial result can prove a call succeeded, never that none did.
    if (response.is_partial && !(Number(row?.[reqIdx] ?? 0) > Number(row?.[failedIdx] ?? 0))) {
      throw new Error('partial ES|QL response without the graded call');
    }
    if (!row) return undefined;
    if (totalIdx === -1 || reqIdx === -1 || failedIdx === -1) return undefined;
    const total = row[totalIdx] as number | null | undefined;
    const required = row[reqIdx] as number | null | undefined;
    if (total == null) return undefined;
    if (total === 0) return undefined; // not reported on this join key
    return { total, required: required ?? 0, failed: Number(row[failedIdx] ?? 0) };
  };

  /** True when this join reaches the agent run as a whole, not only its first spans. */
  const reachesFinishedRun = async (where: string): Promise<boolean> => {
    const response = (await traceEsClient.esql.query({
      query: `FROM traces-*\n| WHERE ${where}\n| STATS agent_runs = COUNT(CASE(attributes.elastic.inference.span.kind == "CHAIN" AND attributes.gen_ai.operation.name == "invoke_agent", 1, NULL)),\n  model_calls = COUNT(CASE(attributes.gen_ai.operation.name == "chat", 1, NULL))`,
    })) as unknown as EsqlResponse;
    const count = (name: string) =>
      Number(response.values?.[0]?.[response.columns.findIndex((c) => c.name === name)] ?? 0);
    return count('agent_runs') > 0 && count('model_calls') > 0;
  };

  interface CallLookup {
    joined?: string;
    uncalled?: { clause: string; total: number };
    joinFailed: boolean;
    runUnfinished?: boolean;
    /** Calls of the graded tool seen when none of them succeeded. */
    failedCalls?: number;
  }

  const errorMessage = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

  const findCall = async (clauses: Array<{ name: string; where: string }>): Promise<CallLookup> => {
    let uncalled: CallLookup['uncalled'];
    let joinFailed = false;
    let failedCalls = 0;
    for (const clause of clauses) {
      try {
        const counts = await countToolSpans(clause.where);
        if (counts && counts.required > counts.failed) return { joined: clause.name, joinFailed };
        failedCalls = Math.max(failedCalls, counts?.failed ?? 0);

        // Another join key may still carry the call, so decide on 0 after trying all.
        uncalled ??= counts && { clause: clause.name, total: counts.total };
      } catch (error) {
        joinFailed = true;
        log.debug(`Tool Routing ${clause.name} join failed: ${errorMessage(error)}`);
      }
    }
    return { uncalled, joinFailed, failedCalls };
  };

  /**
   * "Not called" holds only for a finished run: tool spans can still be arriving, whether none
   * or only some are indexed. So the count is repeated once the finished run is visible.
   */
  const lookUpCall = async (
    clauses: Array<{ name: string; where: string }>
  ): Promise<CallLookup> => {
    const first = await findCall(clauses);
    if (first.joined || first.joinFailed) return first;

    let finishedOn: string | undefined;
    let runLookupFailed = false;
    for (const clause of clauses) {
      try {
        if (await reachesFinishedRun(clause.where)) {
          finishedOn = clause.name;
          break;
        }
      } catch (error) {
        runLookupFailed = true;
        log.debug(`Tool Routing ${clause.name} run lookup failed: ${errorMessage(error)}`);
      }
    }
    if (!finishedOn || runLookupFailed) return { ...first, runUnfinished: true };

    await new Promise((resolve) => setTimeout(resolve, recountDelayMs));
    const second = await findCall(clauses);
    if (second.joined) return second;
    // A failed call seen once stays seen, whatever the recount can read.
    const failedCalls = Math.max(first.failedCalls ?? 0, second.failedCalls ?? 0);
    if (second.joinFailed) return { ...second, failedCalls };
    const uncalled = second.uncalled ?? { clause: finishedOn, total: 0 };
    return { ...second, uncalled, failedCalls };
  };

  return {
    direction: 'maximize',
    name: 'Tool Routing',
    kind: 'CODE',
    evaluate: async ({ output }) => {
      const unmeasured = unmeasuredResult(output);
      if (unmeasured) return unmeasured;

      const result = output as RuleTuningVerdict | undefined;
      const traceId = result?.traceId;
      const conversationId = extractConversationId(result);
      if (!traceId && !conversationId) {
        return {
          score: null,
          label: 'unavailable',
          explanation: 'No traceId and no diagnose conversation_id to join tool spans on',
          metadata: undefined,
        };
      }

      // Stages, in order, using the shared join clauses.
      const clauses = toolSpanJoinClauses({ traceId, conversationId });
      const lookup = await lookUpCall(clauses);
      if (lookup.joined) {
        return {
          score: 1,
          label: undefined,
          explanation: `joined on ${lookup.joined}`,
          metadata: undefined,
        };
      }
      const { uncalled, joinFailed, runUnfinished, failedCalls } = lookup;
      if (failedCalls) {
        return {
          score: null,
          label: 'unavailable',
          explanation:
            `${failedCalls} call(s) of ${RULE_TUNING_INVESTIGATE_TOOL_ID} failed and none was ` +
            'seen to succeed, so this rule is left out of the score',
          metadata: undefined,
        };
      }
      const unfinished = 'The finished agent run could not be established';

      if (uncalled && runUnfinished) {
        return {
          score: null,
          label: 'unavailable',
          explanation: `${unfinished}, so the call may not be indexed yet`,
          metadata: undefined,
        };
      }

      if (joinFailed) {
        return {
          score: null,
          label: 'unavailable',
          explanation:
            'A trace lookup for tool spans failed and the graded call was not found, so it may ' +
            'be among the spans that could not be read',
          metadata: undefined,
        };
      }

      if (uncalled) {
        // The graded tool was not called. Before reporting 0, ask whether this
        // stack's catalog even carries it: a stack without the skill scores 0 on
        // every example for an environment reason, which is UNMEASURED, not a
        // routing failure (and the suite's own kill rule fires on 0s).
        const catalog = await readCatalog();
        if (!catalog?.readable) {
          return {
            score: null,
            label: 'unavailable',
            explanation:
              `${RULE_TUNING_INVESTIGATE_TOOL_ID} was not called, but the Agent Builder catalog ` +
              'could not be read, so it is unknown whether the review could call it' +
              `${catalog ? `: ${catalog.evidence}` : ''}`,
            metadata: undefined,
          };
        }
        if (!catalog.investigateRuleReachable) {
          log.warning(
            `Tool Routing unmeasured: ${RULE_TUNING_INVESTIGATE_TOOL_ID} is not in this ` +
              `stack's Agent Builder catalog (${catalog.evidence})`
          );
          return {
            score: null,
            label: 'unavailable',
            explanation:
              `The graded tool ${RULE_TUNING_INVESTIGATE_TOOL_ID} is absent from this stack's ` +
              `Agent Builder catalog, so the review could not call it: ${catalog.evidence}. ` +
              `Reported as UNMEASURED — a 0 here would be an environment defect, not a ` +
              `routing failure.`,
            metadata: undefined,
          };
        }

        return {
          score: 0,
          label: undefined,
          explanation:
            `joined on ${uncalled.clause}; ${RULE_TUNING_INVESTIGATE_TOOL_ID} was not called in ` +
            `${uncalled.total} TOOL span(s), and the catalog carries it (${catalog.evidence}) — ` +
            'a real 0',
          metadata: undefined,
        };
      }

      // Neither key matched. Distinguish "this cluster holds no agent tool spans at all"
      // (export/config problem) from "spans exist but carry different join keys" (attribute
      // drift) — otherwise every future N/A costs another round of manual trace archaeology.
      let diagnosis = 'probe did not run';
      try {
        const probe = (await traceEsClient.esql.query({
          query: `FROM traces-*
| WHERE attributes.elastic.inference.span.kind == "TOOL"
| STATS tool_spans = COUNT(*)`,
        })) as unknown as EsqlResponse;
        const total = Number(probe.values?.[0]?.[0] ?? 0);
        diagnosis =
          total > 0
            ? `the cluster holds ${total} TOOL span(s) but none match this run's join keys — ` +
              'attribute drift, compare gen_ai.conversation.id / trace.id on a recent span'
            : 'the cluster holds NO TOOL spans at all — agent spans are not exported to the ' +
              'local Scout ES this suite queries (TRACING_ES_URL is ignored; check the EDOT export)';
      } catch (error) {
        diagnosis = `probe failed: ${error instanceof Error ? error.message : String(error)}`;
      }

      log.warning(`Tool Routing unavailable — ${diagnosis}`);
      return {
        score: null,
        label: 'unavailable',
        explanation: `No TOOL spans reachable via the workflow trace id or the diagnose conversation_id. ${
          runUnfinished ? `${unfinished}. ` : ''
        }${diagnosis}`,
        metadata: undefined,
      };
    },
  };
}

/**
 * Setup-time assertion that a run's agent tool spans are actually reachable in the tracing
 * cluster, using the SAME join clauses the Tool Routing evaluator scores with.
 *
 * A traceId on the execution document only proves the workflow was traced; it says nothing
 * about whether Agent Builder exported the tool spans the evaluator counts. Asserting the
 * weaker property armed the evaluators on a run that had no agent output at all
 * (seen in the sibling suite, where 6 of 25 runs produced no rule yet setup
 * passed). Here the probe is a real tuning run (seed → sweep → review), so a probe that
 * carried no join keys at all would fail this assertion rather than silently N/A every
 * trace evaluator.
 */
export const assertToolSpansReachable = async ({
  traceEsClient,
  probe,
  log,
}: {
  traceEsClient: EsClient;
  probe: RuleTuningVerdict;
  log: ToolingLog;
}): Promise<void> => {
  const clauses = toolSpanJoinClauses({
    traceId: probe.traceId,
    conversationId: extractConversationId(probe),
  });

  for (const clause of clauses) {
    try {
      const response = (await traceEsClient.esql.query({
        query: `FROM traces-*\n| WHERE ${clause.where} AND ${TOOL_KIND}\n| STATS tool_spans = COUNT(*)`,
      })) as unknown as EsqlResponse;
      if (Number(response.values?.[0]?.[0] ?? 0) > 0) {
        log.info(`Tool spans reachable via ${clause.name}`);
        return;
      }
    } catch (error) {
      log.debug(
        `Reachability probe on ${clause.name} failed: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  throw new Error(
    `No agent TOOL spans are reachable for the setup probe (tried: ${
      clauses.map((c) => c.name).join(', ') || 'no join keys at all'
    }). Trace-based evaluators would score N/A on every example and the suite would still ` +
      'report a pass. Check that Agent Builder spans are exported to the local Scout ES ' +
      '(TRACING_ES_URL is ignored).'
  );
};
