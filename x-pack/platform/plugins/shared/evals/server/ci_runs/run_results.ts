/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  TERMINAL_CI_RUN_STATES,
  type CiRunCell,
  type CiRunJob,
  type CiRunResultLink,
  type CiRunShard,
  type CiRunSuiteResult,
} from '../../common/ci_runs/ci_runs';

/**
 * Label `run_suite.sh` gives each eval step: `LLM Evals: <suite> / <connector>` with a
 * ` [<shard>]` suffix for sharded suites.
 */
const EVAL_STEP_LABEL = /^LLM Evals: (\S+) \/ (\S+?)(?: \[(.+)\])?$/;

/** The key slug `run_suite.sh` and `suite_owner_notify.sh` use for build meta-data keys. */
export const toMetaDataKeySlug = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');

const FAILED_STATES = new Set(['failed', 'failing', 'broken', 'timed_out', 'expired']);
const RUNNING_STATES = new Set(['running', 'assigned', 'accepted']);
const WAITING_STATES = new Set([
  'scheduled',
  'waiting',
  'limited',
  'limiting',
  'blocked',
  'pending',
]);
const CANCELED_STATES = new Set(['canceled', 'canceling']);

/**
 * State of a group of steps. A failure only makes the group `failed` when nothing else passed;
 * with passed steps it is `partially_failed`, and `failing` while other steps still run.
 */
export const combineStates = (states: string[]): string => {
  if (states.length === 0) return 'waiting';
  const isUnfinished = (state: string) => RUNNING_STATES.has(state) || WAITING_STATES.has(state);
  if (states.some((state) => FAILED_STATES.has(state) || state === 'partially_failed')) {
    if (states.some(isUnfinished)) return 'failing';
    const anyPassed = states.some((state) => state === 'passed' || state === 'partially_failed');
    return anyPassed ? 'partially_failed' : 'failed';
  }
  if (states.some((state) => RUNNING_STATES.has(state))) return 'running';
  if (states.some((state) => WAITING_STATES.has(state))) return 'scheduled';
  if (states.some((state) => CANCELED_STATES.has(state))) return 'canceled';
  return states.find((state) => state !== 'passed') ?? 'passed';
};

interface ParsedEvalStep {
  suiteId: string;
  connectorId: string;
  shardId?: string;
}

export const parseEvalStepLabel = (label: string): ParsedEvalStep | undefined => {
  const match = EVAL_STEP_LABEL.exec(label);
  if (!match) return undefined;
  const [, suiteId, connectorId, shardId] = match;
  return { suiteId, connectorId, ...(shardId ? { shardId } : {}) };
};

const failureLogKey = ({ suiteId, connectorId, shardId }: ParsedEvalStep): string =>
  [
    'kbn-evals:suite-failure-log',
    toMetaDataKeySlug(suiteId),
    toMetaDataKeySlug(connectorId),
    ...(shardId ? [toMetaDataKeySlug(shardId)] : []),
  ].join(':');

/**
 * Whether an experiment link belongs to a cell. Links name the model as it appears at the end
 * of the execution id (`openai-gpt-5.6-sol`), not the connector id (`eis-openai-gpt-5-6-sol`).
 */
const isCellLink = (
  { suite_id: linkSuiteId, model }: CiRunResultLink,
  {
    suiteId,
    connectorId,
    executionId,
  }: { suiteId: string; connectorId: string; executionId?: string }
): boolean => {
  if (linkSuiteId !== suiteId || !model) return false;
  const executionModel = executionId?.split('::').at(-1);
  if (executionModel) return executionModel === model;
  const connectorSlug = toMetaDataKeySlug(connectorId);
  return [model, `eis-${model}`].some(
    (candidate) => toMetaDataKeySlug(candidate) === connectorSlug
  );
};

/**
 * One link per execution: each shard posts its own experiment link, but the experiment page
 * shows the whole execution (every shard's datasets), so they'd all open the same view.
 */
const uniqueByExecution = (links: CiRunResultLink[]): CiRunResultLink[] => {
  const byExecution = new Map<string, CiRunResultLink>();
  for (const link of links) {
    const key = new URL(link.url).searchParams.get('execution_id') ?? link.url;
    if (!byExecution.has(key)) {
      const { shard_id: _shardId, ...rest } = link;
      byExecution.set(key, rest);
    }
  }
  return Array.from(byExecution.values());
};

/**
 * Groups a build's jobs into suite × model cells and attaches the failure log excerpts and
 * triage summaries the eval steps record in build meta-data.
 */
export const toCiRunSuites = ({
  suiteIds,
  jobs,
  metaData = {},
  resultLinks = [],
  buildState,
}: {
  suiteIds: string[];
  jobs: CiRunJob[];
  metaData?: Record<string, string>;
  resultLinks?: CiRunResultLink[];
  /** A suite that never got steps in a finished build didn't run, so it isn't "waiting". */
  buildState?: string;
}): { suites: CiRunSuiteResult[]; otherJobs: CiRunJob[] } => {
  const stepsNeverCreatedState =
    buildState && TERMINAL_CI_RUN_STATES.has(buildState)
      ? buildState === 'canceled'
        ? 'canceled'
        : 'not_run'
      : 'waiting';
  const cellsBySuite = new Map<string, Map<string, CiRunShard[]>>();
  const otherJobs: CiRunJob[] = [];

  for (const job of jobs) {
    const parsed = parseEvalStepLabel(job.label);
    if (!parsed) {
      otherJobs.push(job);
      continue;
    }
    const failureLog = metaData[failureLogKey(parsed)];
    const shard: CiRunShard = {
      ...job,
      ...(parsed.shardId ? { shard_id: parsed.shardId } : {}),
      ...(failureLog ? { failure_log: failureLog } : {}),
    };
    const cells = cellsBySuite.get(parsed.suiteId) ?? new Map<string, CiRunShard[]>();
    cells.set(parsed.connectorId, [...(cells.get(parsed.connectorId) ?? []), shard]);
    cellsBySuite.set(parsed.suiteId, cells);
  }

  const orderedSuiteIds = [
    ...suiteIds,
    ...Array.from(cellsBySuite.keys()).filter((suiteId) => !suiteIds.includes(suiteId)),
  ];

  const suites = orderedSuiteIds.map((suiteId): CiRunSuiteResult => {
    const cells: CiRunCell[] = Array.from(cellsBySuite.get(suiteId)?.entries() ?? []).map(
      ([connectorId, shards]) => {
        const executionId = metaData[`kbn-evals:execution-id:${suiteId}:${connectorId}`];
        return {
          connector_id: connectorId,
          state: combineStates(shards.map(({ state }) => state)),
          shards,
          ...(executionId ? { execution_id: executionId } : {}),
          result_links: uniqueByExecution(
            resultLinks.filter((link) => isCellLink(link, { suiteId, connectorId, executionId }))
          ),
        };
      }
    );
    const triage = metaData[`kbn-evals:triage:${toMetaDataKeySlug(suiteId)}`];
    return {
      suite_id: suiteId,
      state:
        cells.length > 0 ? combineStates(cells.map(({ state }) => state)) : stepsNeverCreatedState,
      cells,
      ...(triage ? { triage } : {}),
    };
  });

  return { suites, otherJobs };
};
