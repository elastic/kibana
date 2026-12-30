/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type {
  UnitPreviewOtlpItem,
  UnitPreviewProblemEffect,
  UnitPreviewRecord,
  UnitPreviewRecordStepResult,
  UnitPreviewSimulateResponse,
  UnitPreviewSimulatedRecord,
  UnitPreviewStepResult,
} from '@kbn/streams-plugin/common';
import type { DocSimulationStatus } from '@kbn/streams-schema';
import {
  defaultColumnOrder,
  flattenOtlpItem,
  flattenSampledRecord,
  type FlatRecord,
  type FlattenableSignal,
} from './flatten_otlp';

// What the answer of `simulate` means for the table and for the list of processors. The answer
// is not checked on the way, so every list is read as possibly missing.

const isSuccessful = (result: UnitPreviewStepResult): boolean =>
  result === 'changed' || result === 'unchanged';

const isSkipped = (result: UnitPreviewStepResult): boolean => result === 'skipped';

/**
 * A step that says nothing about the record: one the record never reached, and one whose output
 * was too large for the preview to keep. The second neither failed nor dropped the record, and
 * the size limit is the preview's own, so a running unit carries on with it.
 */
const isUntold = (result: UnitPreviewStepResult): boolean =>
  result === 'not_run' || result === 'too_large';

/**
 * The status of a record, from what each step of the node did with it. It is the rule of the
 * processing tab (`getDocumentStatus`), where a step that changed the record or left it as it
 * was is a successful one. A step the record never reached, or whose output was too large to
 * keep, does not count.
 */
export const getRecordStatus = (
  steps: readonly UnitPreviewRecordStepResult[]
): DocSimulationStatus => {
  const results = steps.map(({ result }) => result).filter((result) => !isUntold(result));

  // `every` is true for an empty list, so a record that no step ran on would read as skipped.
  if (results.length === 0) {
    return 'parsed';
  }
  if (results.every(isSkipped)) {
    return 'skipped';
  }
  if (results.includes('dropped')) {
    return 'dropped';
  }
  if (results.every((result) => isSuccessful(result) || isSkipped(result))) {
    return 'parsed';
  }
  if (results.some(isSuccessful)) {
    return 'partially_parsed';
  }
  return 'failed';
};

/** Identical errors of one step, with how many records hit them. */
export interface StepProblem {
  message: string;
  count: number;
  effect: UnitPreviewProblemEffect;
  /** The statement of the step that failed, when the service reports it. */
  operation?: number;
}

/** What one step did with the records of an answer. */
export interface StepSummary {
  /** How many records had each result at the step. */
  counts: Record<UnitPreviewStepResult, number>;
  /** The records of the answer. */
  total: number;
  /** The errors of the step, the one most records hit first. */
  problems: StepProblem[];
  /** The paths of the fields the step added or changed. */
  fields: string[];
}

const emptyCounts = (): Record<UnitPreviewStepResult, number> => ({
  changed: 0,
  unchanged: 0,
  skipped: 0,
  dropped: 0,
  failed: 0,
  not_run: 0,
  too_large: 0,
});

const STEP_RESULTS: readonly string[] = Object.keys(emptyCounts());

/**
 * What each step of the answer did, one entry per step. The steps are matched by position to
 * `stepIds`, the ids of the processors that were sent. When the answer has another number of
 * steps, or names another processor at a position, nothing can be told apart, and `undefined`
 * says so: no counts are better than the counts of another processor.
 */
export const summarizeSteps = (
  response: UnitPreviewSimulateResponse,
  stepIds: readonly string[]
): StepSummary[] | undefined => {
  const steps = response.steps ?? [];
  const isMatch =
    steps.length === stepIds.length &&
    steps.every(
      ({ processor }, index) => typeof processor !== 'string' || processor === stepIds[index]
    );
  if (!isMatch) {
    return undefined;
  }

  const records = response.records ?? [];
  const summaries = steps.map(({ fields }): StepSummary => ({
    counts: emptyCounts(),
    total: records.length,
    problems: [],
    fields: fields ?? [],
  }));
  for (const record of records) {
    (record.steps ?? []).forEach(({ result }, index) => {
      const counts = summaries[index]?.counts;
      // A result this Kibana does not know is not counted, and a step past the last is not one.
      if (counts && STEP_RESULTS.includes(result)) {
        counts[result]++;
      }
    });
  }
  for (const { step, message, count, effect, operation } of response.problems ?? []) {
    summaries[step]?.problems.push({
      message,
      count,
      effect,
      ...(operation === undefined ? {} : { operation }),
    });
  }
  summaries.forEach(({ problems }) => problems.sort((left, right) => right.count - left.count));
  return summaries;
};

export const RECORD_AFTER = {
  /** The record leaves the step. */
  output: 'output',
  /** A step dropped the record, or aborted its batch. */
  dropped: 'dropped',
  /** The answer reached its size limit before the output of the record. */
  cut: 'cut',
  /** The output of the record itself was too large for the service to keep. */
  tooLarge: 'tooLarge',
  /** The answer has the steps of the record but not its output, and no limit is the reason. */
  notReturned: 'notReturned',
  /** The answer has nothing for the record: it was not sent, or the run stopped before it. */
  notProcessed: 'notProcessed',
} as const;

export type RecordAfter =
  | {
      kind: typeof RECORD_AFTER.output;
      item: UnitPreviewOtlpItem;
      /** More than one when a step split the record. `item` is the first. */
      itemCount: number;
    }
  | {
      kind:
        | typeof RECORD_AFTER.dropped
        | typeof RECORD_AFTER.cut
        | typeof RECORD_AFTER.tooLarge
        | typeof RECORD_AFTER.notReturned
        | typeof RECORD_AFTER.notProcessed;
    };

/** A step that failed on one record, with what the answer says went wrong. */
export interface RecordFailure {
  /** The step that failed. */
  step: number;
  /** The errors of the step the record hit. Empty when the answer does not name one. */
  problems: Array<Pick<StepProblem, 'message' | 'effect' | 'operation'>>;
}

/** A sampled record with what the answer says about it. */
export interface RecordPair {
  /** The record as it reached the node. */
  record: UnitPreviewRecord;
  /** `undefined` for a record the answer has nothing for. */
  status?: DocSimulationStatus;
  after: RecordAfter;
  /** The steps that failed on the record, in their order. */
  failures: RecordFailure[];
  /** The step that dropped the record. `undefined` when none did. */
  droppedAt?: number;
}

/**
 * The steps that failed on a record. A failed step points at its errors by their place in the
 * `problems` of the answer; a place that holds nothing is passed over.
 */
const toFailures = (
  steps: readonly UnitPreviewRecordStepResult[],
  problems: UnitPreviewSimulateResponse['problems'] | undefined
): RecordFailure[] =>
  steps.flatMap(({ result, problems: indexes }, step): RecordFailure[] =>
    result === 'failed'
      ? [
          {
            step,
            problems: (indexes ?? []).flatMap((index) => {
              const problem = problems?.[index];
              return problem
                ? [
                    {
                      message: problem.message,
                      effect: problem.effect,
                      ...(problem.operation === undefined ? {} : { operation: problem.operation }),
                    },
                  ]
                : [];
            }),
          },
        ]
      : []
  );

const toAfter = (
  result: UnitPreviewSimulatedRecord | undefined,
  isTruncated: boolean
): RecordAfter => {
  if (!result) {
    return { kind: RECORD_AFTER.notProcessed };
  }
  // A missing output and an empty one are not the same: the first was left out, the second dropped.
  const { output } = result;
  if (!Array.isArray(output)) {
    // Why it was left out is not said, so it is read from the rest of the answer. An answer that
    // no limit cut and that still has no output is one of a service that does not give it yet.
    if ((result.steps ?? []).some((step) => step.result === 'too_large')) {
      return { kind: RECORD_AFTER.tooLarge };
    }
    return { kind: isTruncated ? RECORD_AFTER.cut : RECORD_AFTER.notReturned };
  }
  const [item] = output;
  return item === undefined
    ? { kind: RECORD_AFTER.dropped }
    : { kind: RECORD_AFTER.output, item, itemCount: output.length };
};

const toDroppedAt = (
  steps: readonly UnitPreviewRecordStepResult[]
): Pick<RecordPair, 'droppedAt'> => {
  const step = steps.findIndex(({ result }) => result === 'dropped');
  return step === -1 ? {} : { droppedAt: step };
};

/**
 * Each sampled record with its result, in the order of the sample. The answer does not have to
 * hold every record, or in that order, so they are matched by id.
 */
export const pairRecords = (
  sampled: readonly UnitPreviewRecord[],
  response: UnitPreviewSimulateResponse
): RecordPair[] => {
  const results = new Map<string, UnitPreviewSimulatedRecord>();
  for (const result of response.records ?? []) {
    if (!results.has(result.id)) {
      results.set(result.id, result);
    }
  }
  return sampled.map((record): RecordPair => {
    const result = results.get(record?.id);
    return {
      record,
      ...(result ? { status: getRecordStatus(result.steps ?? []) } : {}),
      after: toAfter(result, response.truncated === true),
      failures: toFailures(result?.steps ?? [], response.problems),
      ...toDroppedAt(result?.steps ?? []),
    };
  });
};

/** The statuses in the order they are listed in: from all went well to the record is gone. */
export const RECORD_STATUSES: readonly DocSimulationStatus[] = [
  'parsed',
  'partially_parsed',
  'skipped',
  'failed',
  'dropped',
];

/** How many records have each status. A record the answer has nothing for is in none. */
export const countRecordStatuses = (
  pairs: readonly RecordPair[]
): Record<DocSimulationStatus, number> => {
  const counts: Record<DocSimulationStatus, number> = {
    parsed: 0,
    partially_parsed: 0,
    skipped: 0,
    failed: 0,
    dropped: 0,
  };
  for (const { status } of pairs) {
    if (status) {
      counts[status]++;
    }
  }
  return counts;
};

/** The places in `pairs` of the records with a status, or of all of them without one. */
export const indexesOfStatus = (
  pairs: readonly RecordPair[],
  status: DocSimulationStatus | undefined
): number[] =>
  pairs.flatMap((pair, index) => (status === undefined || pair.status === status ? [index] : []));

/**
 * The column that holds the status of a record. It is not a field: no path of a record is a
 * single word, so it cannot be mistaken for one.
 */
export const RECORD_STATUS_COLUMN = i18n.translate(
  'xpack.streams.processingFlyout.preview.statusColumn',
  { defaultMessage: 'Status' }
);

/**
 * The table rows of simulated records: each record as it leaves the step, with its status. A
 * record that does not leave it, or whose output is not in the answer, keeps the values it was
 * sampled with, so the row stays in the table and its status says what happened.
 */
export const toSimulatedRows = (
  pairs: readonly RecordPair[],
  signal: FlattenableSignal
): FlatRecord[] =>
  pairs.map(({ record, status, after }) => ({
    ...(status ? { [RECORD_STATUS_COLUMN]: status } : {}),
    ...(after.kind === RECORD_AFTER.output
      ? flattenOtlpItem(after.item, signal)
      : flattenSampledRecord(record, signal)),
  }));

/**
 * The columns the table of simulated records shows first: the status, the fields the steps
 * added or changed, then the leading columns of the signal.
 */
export const simulatedColumnOrder = (
  signal: FlattenableSignal,
  rows: readonly FlatRecord[],
  detectedFields: readonly string[] = []
): string[] => {
  const columns = new Set(rows.flatMap((row) => Object.keys(row)));
  return [
    ...new Set([
      ...(columns.has(RECORD_STATUS_COLUMN) ? [RECORD_STATUS_COLUMN] : []),
      ...detectedFields.filter((field) => columns.has(field)),
      ...defaultColumnOrder(signal, rows),
    ]),
  ];
};
