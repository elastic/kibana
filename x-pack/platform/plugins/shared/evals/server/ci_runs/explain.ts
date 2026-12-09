/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import { defaultInferenceEndpoints, type ToolSchema } from '@kbn/inference-common';
import type { CiRunCell, CiRunDetail, CiRunShard } from '../../common/ci_runs/ci_runs';
import {
  CI_RUN_CAUSES,
  CI_RUN_CONFIDENCE,
  CI_RUN_OUTCOMES,
  type CiRunBaseline,
  type CiRunExplainFocus,
  type CiRunExplainRequest,
  type CiRunExplanation,
} from '../../common/ci_runs/explain';
import { classifyFailure } from '../../common/ci_runs/failure_category';
import { redactSecrets, tail } from './redact';
import type { EvaluatorScore } from './run_scores';

/**
 * Explanations use one fixed model so answers are consistent across users and deployments. The
 * task is short structured summarization of logs and scores, so a fast, low-cost model with a
 * large context window fits better than a frontier model.
 */
export const EXPLAIN_MODEL_ID = defaultInferenceEndpoints.OPENAI_GPT_6_LUNA;

interface ExplainConnector {
  id: string;
  name: string;
}

/**
 * Connector to explain with: the requested one, else GPT-6 Luna, else the deployment default
 * (for stacks without that endpoint, such as a local Kibana without EIS).
 */
export const resolveExplainConnector = async ({
  requestedId,
  getConnectorById,
  getDefaultConnector,
}: {
  requestedId?: string;
  getConnectorById: (connectorId: string) => Promise<ExplainConnector | undefined>;
  getDefaultConnector: () => Promise<ExplainConnector | undefined>;
}): Promise<ExplainConnector | undefined> => {
  if (requestedId) {
    return getConnectorById(requestedId);
  }
  const fixed = await getConnectorById(EXPLAIN_MODEL_ID).catch(() => undefined);
  return fixed ?? getDefaultConnector();
};

/** Log budget per scope: one step can afford its full excerpt, a whole run only a snippet each. */
const LOG_LIMITS: Record<CiRunExplainRequest['scope'], { perLog: number; maxLogs: number }> = {
  shard: { perLog: 4000, maxLogs: 1 },
  cell: { perLog: 1500, maxLogs: 6 },
  run: { perLog: 800, maxLogs: 8 },
};

export interface CellScores {
  current?: EvaluatorScore[];
  baseline?: EvaluatorScore[];
  baselineRun?: CiRunBaseline;
}

const describeBaselineRun = ({
  schedule,
  build_number: buildNumber,
  created_at: createdAt,
}: CiRunBaseline): string =>
  [
    `the latest ${schedule} run on main`,
    buildNumber ? `build #${buildNumber}` : undefined,
    createdAt ? createdAt.slice(0, 10) : undefined,
  ]
    .filter(Boolean)
    .join(', ');

export const toCellKey = (suiteId: string, connectorId: string): string =>
  `${suiteId}::${connectorId}`;

const isFailedState = (state: string): boolean =>
  ['failed', 'failing', 'broken', 'timed_out', 'expired'].includes(state);

const toHosts = ({ result_links: links }: CiRunCell): string[] =>
  Array.from(new Set(links.map(({ url }) => new URL(url).host)));

const formatScores = (
  { current, baseline, baselineRun }: CellScores,
  cell: CiRunCell
): string[] => {
  if (!current?.length) {
    const hosts = toHosts(cell);
    return [
      hosts.length > 0
        ? `    Scores: exported to the evals golden cluster (${hosts.join(', ')}), not readable from here, so there is no score comparison. This is expected and not an export problem.`
        : '    Scores: none found in this Kibana and the step posted no result links',
    ];
  }
  const baselineByEvaluator = new Map((baseline ?? []).map((score) => [score.evaluator, score]));
  return [
    `    Scores (mean per evaluator, 0-1, higher is better unless the evaluator measures cost or latency)${
      baseline?.length && baselineRun
        ? `, compared with ${describeBaselineRun(baselineRun)}`
        : ', no scheduled main run to compare with'
    }:`,
    ...current.map(({ evaluator, mean, count }) => {
      const reference = baselineByEvaluator.get(evaluator);
      const delta = reference ? mean - reference.mean : undefined;
      const comparison =
        reference && delta !== undefined
          ? ` vs main ${reference.mean.toFixed(3)} (${delta >= 0 ? '+' : ''}${delta.toFixed(3)})`
          : '';
      return `      - ${evaluator}: ${mean.toFixed(3)} (n=${count})${comparison}`;
    }),
  ];
};

const formatShard = (shard: CiRunShard, includeLog: boolean, perLog: number): string[] => {
  const lines = [
    `      Step ${shard.shard_id ? `shard ${shard.shard_id}` : '(whole suite)'}: ${shard.state}${
      shard.started_at && shard.finished_at
        ? `, ${Math.round(
            (new Date(shard.finished_at).getTime() - new Date(shard.started_at).getTime()) / 60000
          )} min`
        : ''
    }`,
  ];
  const classification = isFailedState(shard.state)
    ? classifyFailure({ state: shard.state, log: shard.failure_log })
    : undefined;
  if (classification) {
    lines.push(
      `        Rule-based category: ${classification.category}${
        classification.headline ? `; key line: ${classification.headline}` : ''
      }`
    );
  }
  if (includeLog && shard.failure_log) {
    lines.push('        End of the run log:', '```', tail(shard.failure_log, perLog), '```');
  }
  return lines;
};

/**
 * Builds the context for one explanation from what the run page already knows: states, steps,
 * recorded failure logs and triage, and scores compared with the latest scheduled main run. Secrets are
 * redacted before anything is returned.
 */
export const buildExplainContext = ({
  detail,
  request: { scope, suite_id: suiteId, connector_id: connectorId, job_id: jobId, focus },
  scores,
}: {
  detail: CiRunDetail;
  request: CiRunExplainRequest;
  scores: Map<string, CellScores>;
}): string => {
  const { perLog, maxLogs } = LOG_LIMITS[scope];
  let logsLeft = maxLogs;

  const modelsRun = Array.from(
    new Set(detail.suites.flatMap(({ cells }) => cells.map(({ connector_id: id }) => id)))
  );
  const lines = [
    `Build #${detail.number} of the ${detail.pipeline.replace('_', '-')} evals pipeline: "${detail.message}"`,
    `State: ${detail.outcome_state}${
      detail.outcome_state === detail.state ? '' : ` (Buildkite reports ${detail.state})`
    }. Code: ${detail.pull_request ? `PR #${detail.pull_request}` : detail.branch}.`,
    `Models run: ${(modelsRun.length ? modelsRun : detail.model_groups).join(', ') || 'unknown'}. Judge: ${
      detail.settings.judge_connector_id ?? 'pipeline default'
    }.`,
  ];

  const suites = detail.suites.filter(({ suite_id: id }) => scope === 'run' || id === suiteId);
  for (const suite of suites) {
    lines.push('', `Suite ${suite.suite_id}: ${suite.state}`);
    if (suite.triage && scope !== 'shard') {
      lines.push('  Pipeline triage summary:', suite.triage);
    }
    if (suite.cells.length === 0) {
      lines.push('  No steps were created for this suite.');
    }
    const cells: CiRunCell[] = suite.cells.filter(
      ({ connector_id: id }) => scope === 'run' || id === connectorId
    );
    const otherCells = suite.cells.filter(
      ({ connector_id: id }) => !cells.some((cell) => cell.connector_id === id)
    );
    if (otherCells.length > 0) {
      lines.push(
        `  Other models in this suite (not in scope): ${otherCells
          .map(({ connector_id: id, state }) => `${id}: ${state}`)
          .join(', ')}`
      );
    }
    for (const cell of cells) {
      const passed = cell.shards.filter(({ state }) => state === 'passed').length;
      lines.push(
        `  Model ${cell.connector_id}: ${cell.state} (${passed} of ${cell.shards.length} steps passed)`,
        ...(focus === 'failures'
          ? []
          : formatScores(scores.get(toCellKey(suite.suite_id, cell.connector_id)) ?? {}, cell))
      );
      const shards = cell.shards.filter(({ id }) => scope !== 'shard' || id === jobId);
      for (const shard of shards) {
        const includeLog =
          focus !== 'scores' &&
          logsLeft > 0 &&
          isFailedState(shard.state) &&
          Boolean(shard.failure_log);
        if (includeLog) logsLeft -= 1;
        lines.push(...formatShard(shard, includeLog, perLog));
      }
    }
  }

  const otherFailures = detail.other_jobs.filter(({ state }) => isFailedState(state));
  if (scope === 'run' && otherFailures.length > 0) {
    lines.push(
      '',
      `Non-eval steps that failed: ${otherFailures.map(({ label, state }) => `${label} (${state})`).join(', ')}`
    );
  }

  return redactSecrets(lines.join('\n'));
};

export const EXPLAIN_SYSTEM_PROMPT = `You help Kibana engineers understand on-demand LLM evaluation runs on Buildkite.
A run executes eval suites (Playwright specs) against one or more models; each suite × model has one step per shard.
Be concise and concrete. Base every statement on the context; never invent facts, numbers or log lines.
Distinguish clearly between:
- infrastructure problems (connections failed, the Kibana or Elasticsearch under test was down, agents lost),
- rate limiting, auth and timeouts,
- test assertion failures (a spec expected something else),
- model quality problems (low or dropping scores).
For a passing run, say whether the scores look healthy and call out evaluators that dropped compared with the scheduled main run (the daily or weekly pipeline on main; "vs main" in the context).
When only one model is in scope and it passed, a failed suite or build comes from the other models listed; say that briefly instead of speculating.
Scores that live in the evals golden cluster are expected: say the comparison is not available here, not that the export failed. Call it "the evals golden cluster", not by its host name.
If the context is not enough to tell, say so and use low confidence.

Writing style:
- Plain English for a busy engineer. Short sentences, no jargon from the context.
- Write states as words ("partially failed", "timed out"), never as identifiers like partially_failed.
- Refer to steps by their shard name (e.g. "the customer0-connector-probes shard") and to models by name without the "eis-" prefix.
- The summary adds to the headline; never repeat it.
- Evidence items are short facts, at most 15 words each; quote at most one log line, inside backticks.
- Next steps start with a verb and say exactly what to open, check or run.`;

const listOf = (description: string) =>
  ({ type: 'array', items: { type: 'string' }, description }) as const;

export const EXPLAIN_OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    outcome: { type: 'string', enum: [...CI_RUN_OUTCOMES], description: 'Overall outcome.' },
    headline: {
      type: 'string',
      description: 'One sentence (max 15 words) stating the key finding, readable at a glance.',
    },
    summary: {
      type: 'string',
      description:
        'One or two short sentences (max 45 words) adding why it happened and what it means; do not repeat the headline.',
    },
    cause: {
      type: 'string',
      enum: [...CI_RUN_CAUSES],
      description: 'Main cause; "none" when everything passed and scores look healthy.',
    },
    evidence: listOf(
      'Up to 3 short facts (max 15 words each) from the logs or scores; put a quoted log line in backticks.'
    ),
    next_steps: listOf('Up to 3 concrete next actions, each starting with a verb.'),
    confidence: { type: 'string', enum: [...CI_RUN_CONFIDENCE] },
  },
  required: ['outcome', 'headline', 'summary', 'cause', 'evidence', 'next_steps', 'confidence'],
} as const satisfies ToolSchema;

const SCOPE_INSTRUCTIONS: Record<CiRunExplainRequest['scope'], string> = {
  run: 'Summarize the whole run: which suites and models failed and why, and how the scores look.',
  cell: 'Explain this model in this suite: what failed, what passed, and how its scores compare with main.',
  shard: 'Explain why this step ended the way it did, quoting the key log lines.',
};

const FOCUS_INSTRUCTIONS: Record<CiRunExplainFocus, string> = {
  failures:
    "Explain why this model's steps failed in this suite, using their logs. Do not discuss scores or main.",
  scores:
    "Compare this model's scores in this suite with the baseline run on main: which evaluators improved or dropped and whether it matters. Do not analyse step logs.",
};

export const buildExplainInput = (
  { scope, focus }: Pick<CiRunExplainRequest, 'scope' | 'focus'>,
  context: string
): string =>
  `${scope === 'cell' && focus ? FOCUS_INSTRUCTIONS[focus] : SCOPE_INSTRUCTIONS[scope]}\n\nContext:\n${context}`;

const MAX_ITEMS = 3;

/** Trims the model's lists so the UI always stays compact. */
export const normalizeExplanation = (output: CiRunExplanation): CiRunExplanation => ({
  ...output,
  evidence: (output.evidence ?? []).slice(0, MAX_ITEMS),
  next_steps: (output.next_steps ?? []).slice(0, MAX_ITEMS),
});

const CACHE_TTL_MS = 60 * 60 * 1000;
const CACHE_MAX_ENTRIES = 200;

export interface CachedExplanation {
  explanation: CiRunExplanation;
  generatedAt: string;
}

/** In-memory cache so re-opening an explanation doesn't call the model again. */
export const createExplanationCache = ({ now = Date.now }: { now?: () => number } = {}) => {
  const entries = new Map<string, { expiresAt: number; value: CachedExplanation }>();
  return {
    key: (parts: string[]): string => createHash('sha256').update(parts.join('\n')).digest('hex'),
    get: (key: string): CachedExplanation | undefined => {
      const entry = entries.get(key);
      if (!entry || entry.expiresAt <= now()) {
        entries.delete(key);
        return undefined;
      }
      return entry.value;
    },
    set: (key: string, value: CachedExplanation): void => {
      if (entries.size >= CACHE_MAX_ENTRIES) {
        const oldest = entries.keys().next().value;
        if (oldest !== undefined) entries.delete(oldest);
      }
      entries.set(key, { expiresAt: now() + CACHE_TTL_MS, value });
    },
  };
};

export type ExplanationCache = ReturnType<typeof createExplanationCache>;
