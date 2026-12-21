/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { countBy, partition, uniqBy } from 'lodash';
import type { Logger } from '@kbn/core/server';
import { isUnlinkedExecution } from '@kbn/alertzero-common';
import type { HuntForThreatHit, HuntUnlinkedMatchValidation } from '@kbn/alertzero-common';
import { runWithinDeadline } from '../../../../step_types/report_worker_outcome/run_within_deadline';
import type { HuntCoordinatorTier1 } from '../hunt_coordinator';
import { isUnlinkedMatch } from '../common/completeness';
import { isCorroborated } from '../common/sse_mapper';
import type { HuntBehaviorResult, UnlinkedMatchRows } from '../tier2/types';
import { decideMatchOutcome } from './decide_match_outcome';
import { HUNT_MATCH_MAX_ROWS } from './validate_hunt_match';
import type { HuntMatchInput, HuntMatchRow, HuntMatchValidation } from './validate_hunt_match';
import { unlinkedMatchGapDetail } from './unlinked_match_text';

/** Core feature flag that turns the model check of each match off; on unless set to false. */
export const MATCH_VALIDATION_FEATURE_FLAG = 'alertzero.hunt.matchValidation.enabled';

const HUNT_BUDGET_MS = 60_000;
const CALL_BUDGET_MS = 20_000;
const MIN_CALL_MS = 5_000;
const MAX_CALLS_IN_FLIGHT = 3;
const LOGGED_ERROR_MESSAGE_MAX = 200;
const FIELDS_LEFT_OUT_OF_PROMPT: ReadonlySet<string> = new Set(['_id', '_index']);

const describeError = (error: unknown): string => {
  const { name, message } = error instanceof Error ? error : { name: typeof error, message: '' };
  const cut =
    message.length > LOGGED_ERROR_MESSAGE_MAX
      ? `${message.slice(0, LOGGED_ERROR_MESSAGE_MAX)}...`
      : message;
  return cut ? `${name}: ${cut}` : name;
};

export interface MatchToValidate {
  techniqueId: string;
  input: HuntMatchInput;
  /** Every required-index row the query matched, which can be more than the rows in `input`. */
  rowsMatched: number;
}

export type ValidateMatch = (
  input: HuntMatchInput,
  signal: AbortSignal
) => Promise<HuntMatchValidation>;

/** What the check settled for one match, and the rows its answer relied on. */
export interface CheckedMatch {
  validation: HuntUnlinkedMatchValidation;
  /** Ids of rows in the match's `input.rows`, empty unless the model answered in time. */
  citedRowIds: readonly string[];
}

type CallResult =
  | { kind: 'not_called'; budgetSpent: boolean }
  | { kind: 'failed' }
  | { kind: 'answered'; answer: HuntMatchValidation };

const settle = ({ input, rowsMatched }: MatchToValidate, call: CallResult): CheckedMatch => {
  const rows = {
    budgetSpent: call.kind === 'not_called' && call.budgetSpent,
    callFailed: call.kind === 'failed',
    rowLimitReached: input.row_limit_reached,
    rowsMatched,
    rowsShown: Math.min(input.rows.length, HUNT_MATCH_MAX_ROWS),
  };
  if (call.kind !== 'answered') {
    return { validation: decideMatchOutcome(rows), citedRowIds: [] };
  }
  const { verdict, severity, reason, row_ids: citedRowIds } = call.answer;
  return {
    validation: {
      ...decideMatchOutcome({ ...rows, verdict, severity }),
      ...(reason ? { reason } : {}),
    },
    citedRowIds,
  };
};

/** Checks each match under the limit with the model, three at a time within one 60 second budget. */
export const validateMatchesWithinBudget = async ({
  matches,
  validate,
  logger,
}: {
  matches: MatchToValidate[];
  validate: ValidateMatch;
  logger: Logger;
}): Promise<Map<string, CheckedMatch>> => {
  const settled = new Map<string, CheckedMatch>();
  if (matches.length === 0) return settled;

  const startedAt = Date.now();
  const deadline = startedAt + HUNT_BUDGET_MS;
  const [atLimit, queue] = partition(matches, ({ input }) => input.row_limit_reached);
  for (const match of atLimit) {
    settled.set(match.techniqueId, settle(match, { kind: 'not_called', budgetSpent: false }));
  }

  const hunt = new AbortController();
  const huntTimer = setTimeout(() => hunt.abort(), HUNT_BUDGET_MS);
  let calls = 0;
  const worker = async (): Promise<void> => {
    let match = queue.shift();
    while (match) {
      const left = deadline - Date.now();
      if (left < MIN_CALL_MS) {
        settled.set(match.techniqueId, settle(match, { kind: 'not_called', budgetSpent: true }));
      } else {
        calls += 1;
        const { input, techniqueId } = match;
        const deadlineMs = Math.min(CALL_BUDGET_MS, left);
        let timedOut = false;
        const answer = await runWithinDeadline<HuntMatchValidation | undefined>({
          abortSignal: hunt.signal,
          deadlineMs,
          onDeadline: () => {
            timedOut = true;
            return undefined;
          },
          task: (signal) => validate(input, signal),
        }).catch((error: unknown) => {
          // A call that rejects because its deadline aborted it gets the deadline warning below.
          if (!timedOut) {
            logger.warn(
              `[hunt:validate] ${techniqueId}: the model call failed (${describeError(
                error
              )}); recorded check_failed.`
            );
          }
          return undefined;
        });
        if (timedOut) {
          logger.warn(
            `[hunt:validate] ${techniqueId}: the model call passed its ${(
              deadlineMs / 1000
            ).toFixed(1)}s deadline; recorded check_failed.`
          );
        }
        settled.set(
          match.techniqueId,
          settle(match, answer && !timedOut ? { kind: 'answered', answer } : { kind: 'failed' })
        );
      }
      match = queue.shift();
    }
  };
  try {
    await Promise.all(
      Array.from({ length: Math.min(MAX_CALLS_IN_FLIGHT, queue.length) }, () => worker())
    );
  } finally {
    clearTimeout(huntTimer);
  }

  const counts = Object.entries(
    countBy([...settled.values()], ({ validation }) => validation.reason_code)
  )
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([code, count]) => `${code}=${count}`)
    .join(', ');
  logger.info(
    `[hunt:validate] checked ${settled.size} match(es) with ${calls} model call(s) in ${(
      (Date.now() - startedAt) /
      1000
    ).toFixed(1)}s: ${counts}; ${atLimit.length} at the row limit sent no call.`
  );
  return settled;
};

const rowIdOf = (position: number): string => String(position + 1);

const promptRowsOf = ({ columns, requiredRows }: UnlinkedMatchRows): HuntMatchRow[] =>
  requiredRows.map((row, index) => ({
    id: rowIdOf(index),
    fields: Object.fromEntries(
      columns.flatMap(({ name }, column) =>
        FIELDS_LEFT_OUT_OF_PROMPT.has(name) || row[column] == null ? [] : [[name, row[column]]]
      )
    ),
  }));

/** The stored rows with the ones the check cited moved to the front, storing as many rows as before. */
const withCitedRowsFirst = (
  hits: HuntForThreatHit[] | undefined,
  rowHits: UnlinkedMatchRows['rowHits'] | undefined,
  citedRowIds: readonly string[]
): HuntForThreatHit[] | undefined => {
  if (!hits || hits.length === 0 || !rowHits) return hits;
  const hitByRowId = new Map(rowHits.map((hit, index) => [rowIdOf(index), hit]));
  const cited = citedRowIds.flatMap((id) => hitByRowId.get(id) ?? []);
  if (cited.length === 0) return hits;
  return uniqBy([...cited, ...hits], ({ index, id }) => JSON.stringify([index, id])).slice(
    0,
    hits.length
  );
};

/** Checks each uncorroborated match and writes its outcome onto the match and, without the reason, its gap. */
export const withMatchValidation = async ({
  tier1,
  tier2,
  unlinkedMatchRows,
  reportText,
  validate,
  logger,
}: {
  tier1: HuntCoordinatorTier1;
  tier2: HuntBehaviorResult;
  unlinkedMatchRows?: ReadonlyMap<string, UnlinkedMatchRows>;
  reportText: string;
  validate: ValidateMatch;
  logger: Logger;
}): Promise<HuntBehaviorResult> => {
  const matches = tier2.behaviors.flatMap(
    ({ technique_id: techniqueId, technique_name: name, execution }): MatchToValidate[] => {
      const held = unlinkedMatchRows?.get(techniqueId);
      if (
        !held ||
        !execution ||
        !isUnlinkedExecution(execution) ||
        isCorroborated({ tier1, tier2: { ...tier2, tier: 2 } }, techniqueId)
      ) {
        return [];
      }
      return [
        {
          techniqueId,
          rowsMatched: execution.row_count,
          input: {
            attack_story: reportText,
            technique: { id: techniqueId, name },
            esql: held.esql,
            rows: promptRowsOf(held),
            row_limit_reached: execution.row_limit_reached === true,
          },
        },
      ];
    }
  );
  const settled = await validateMatchesWithinBudget({ matches, validate, logger });
  if (settled.size === 0) return tier2;

  const behaviors = tier2.behaviors.map((behavior) => {
    const { technique_id: techniqueId, unlinked_match: stored } = behavior;
    const checked = settled.get(techniqueId);
    if (!checked) return behavior;
    const { validation, citedRowIds } = checked;
    const hits = withCitedRowsFirst(
      stored?.hits,
      unlinkedMatchRows?.get(techniqueId)?.rowHits,
      citedRowIds
    );
    return { ...behavior, unlinked_match: { ...stored, ...(hits ? { hits } : {}), validation } };
  });
  const incomplete = tier2.incomplete?.map((gap) => {
    const { reason, technique_id: techniqueId } = gap;
    const validation = techniqueId ? settled.get(techniqueId)?.validation : undefined;
    const execution = behaviors.find(({ technique_id: id }) => id === techniqueId)?.execution;
    if (!techniqueId || !validation || !execution || !isUnlinkedMatch(reason)) return gap;
    return {
      ...gap,
      detail: unlinkedMatchGapDetail({
        techniqueId,
        rowCount: execution.row_count,
        rowLimitReached: execution.row_limit_reached,
        validation,
      }),
    };
  });
  return { ...tier2, behaviors, ...(incomplete ? { incomplete } : {}) };
};
