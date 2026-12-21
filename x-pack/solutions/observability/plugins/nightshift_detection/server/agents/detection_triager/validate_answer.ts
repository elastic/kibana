/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  TriagerAnswer,
  TriagerSeverity,
  TriagerVerdict,
  ValidationCorrection,
} from '../../../common/detection_triager_answer';
import {
  ROW_REF_PATTERN,
  TRIAGER_ANSWER_LIMITS,
  TRIAGER_SEVERITIES,
  TRIAGER_SEVERITY_FLOOR,
} from '../../../common/detection_triager_answer';
import { SIGNAL_EVIDENCE_ID } from '../../lib/judge_case/constants';
import type { JudgeCase } from '../../lib/judge_case/judge_case_types';

/**
 * The rows `detection_read_case_evidence` returned in one case: evidence id to the number of rows returned, so
 * `E2#3` is valid only when `E2` returned at least 3 rows.
 */
export type ReturnedRows = Readonly<Record<string, number>>;

export interface ValidateAnswerParams {
  answer: TriagerAnswer;
  judgeCase: JudgeCase;
  returnedRows: ReturnedRows;
  /** `in_topology` per name `lookup_service_topology` looked up; a name not in it was not looked up. */
  dependencyLookups: Readonly<Record<string, boolean | null>>;
}

/** The answer after validation, and every correction made to it. */
export interface ValidatedAnswer {
  status: 'valid';
  answer: TriagerAnswer;
  corrections: ValidationCorrection[];
}

/** An answer that cites what the case or the tools never held: nothing is corrected. */
export interface InvalidAnswer {
  status: 'invalid';
  reason: string;
}

export type ValidationResult = ValidatedAnswer | InvalidAnswer;

const severityRank = (severity: TriagerSeverity): number => TRIAGER_SEVERITIES.indexOf(severity);

const invalid = (reason: string): InvalidAnswer => ({ status: 'invalid', reason });

/** A row ref `detection_read_case_evidence` returned in this case, or why it is not one. */
const unreturnedRowRef = (ref: string, returnedRows: ReturnedRows): string | undefined => {
  const match = ROW_REF_PATTERN.exec(ref);
  if (!match) return `${ref} is not a row ref`;
  const [, evidenceId, index] = match;
  return Number(index) <= (returnedRows[evidenceId] ?? 0)
    ? undefined
    : `${ref} is a row the tools did not return`;
};

/**
 * Checks an answer against its case and the rows the tools returned. One rule per input:
 * - A citation of something the case or the tools never held (an evidence id not in the case, a
 *   `join_event_id` that is neither a candidate nor the closed event, a row ref `detection_read_case_evidence` did not return, two verdicts
 *   for one evidence item) makes the answer `invalid`; nothing is corrected.
 * - `impact.reach` with a numerator over its denominator is `invalid` too.
 * - Everything else is corrected and returned with the list of corrections: a `confirms` or
 *   `off_topic` on evidence that is not `found`, evidence without a verdict, a `refutes` that cites
 *   no row of its own evidence, a lowering below the floor with no `severity_row_refs` row (to the floor), `critical`
 *   with none (to `high`), and a model-written `in_topology` (overwritten by the lookup).
 */
export const validateAnswer = ({
  answer,
  judgeCase,
  returnedRows,
  dependencyLookups,
}: ValidateAnswerParams): ValidationResult => {
  const evidenceStatus = new Map(judgeCase.evidence.map(({ id, result }) => [id, result]));
  // The events the signal may join: the candidates of a join case, the closed event of a new episode.
  const joinableIds = new Set([
    ...(judgeCase.candidates ?? []).map(({ event }) => event.id),
    ...(judgeCase.closed_event ? [judgeCase.closed_event.id] : []),
  ]);
  const isKnownEvidence = (id: string): boolean => evidenceStatus.has(id);

  const impactEvidenceIds = [
    ...(answer.impact?.affected ?? []).flatMap(({ evidence_ids: ids }) => ids),
    ...(answer.impact?.gaps ?? []).flatMap(({ evidence_ids: ids }) => ids),
    ...(answer.impact?.reach?.evidence_ids ?? []),
  ];
  const unknownEvidence = [
    ...answer.verdicts.map(({ evidence_id: id }) => id),
    ...impactEvidenceIds,
  ].find((id) => !isKnownEvidence(id));
  if (unknownEvidence !== undefined) {
    return invalid(`${unknownEvidence} is not evidence of this case`);
  }

  if (answer.join_event_id !== undefined && !joinableIds.has(answer.join_event_id)) {
    return invalid(`${answer.join_event_id} is not an event this case can join`);
  }

  const verdictIds = answer.verdicts.map(({ evidence_id: id }) => id);
  const duplicate = verdictIds.find((id, index) => verdictIds.indexOf(id) !== index);
  if (duplicate !== undefined) return invalid(`${duplicate} has more than one verdict`);

  const citedRefs = [
    ...answer.verdicts.flatMap(({ row_refs: refs }) => refs ?? []),
    ...(answer.severity_row_refs ?? []),
  ];
  for (const ref of citedRefs) {
    const problem = unreturnedRowRef(ref, returnedRows);
    if (problem) return invalid(problem);
  }

  const reach = answer.impact?.reach;
  if (reach && reach.numerator > reach.denominator) {
    return invalid('impact.reach has a numerator over its denominator');
  }

  const corrections: ValidationCorrection[] = [];

  const verdicts: TriagerVerdict[] = answer.verdicts.map((verdict, index) => {
    const path = `verdicts[${index}]`;
    const { verdict: value, evidence_id: evidenceId, row_refs: refs } = verdict;
    if (
      (value === 'confirms' || value === 'off_topic') &&
      (evidenceStatus.get(evidenceId) !== 'found' || (returnedRows[evidenceId] ?? 0) === 0)
    ) {
      const status = evidenceStatus.get(evidenceId);
      corrections.push({
        code: 'verdict_without_rows',
        path,
        message:
          status === 'found'
            ? `${evidenceId} was never read, so ${value} became inconclusive.`
            : `${evidenceId} has no rows to read (${status}), so ${value} became inconclusive.`,
      });
      return { ...verdict, verdict: 'inconclusive' };
    }
    // A refutation rests on rows of the evidence it refutes: a row of another item says nothing about it.
    if (value === 'refutes' && !(refs ?? []).some((ref) => ref.startsWith(`${evidenceId}#`))) {
      corrections.push({
        code: 'unsupported_refutation',
        path,
        message: `A refutation of ${evidenceId} cites no row of ${evidenceId}, so it became inconclusive.`,
      });
      return { ...verdict, verdict: 'inconclusive' };
    }
    return verdict;
  });

  for (const { id } of judgeCase.evidence) {
    if (verdictIds.includes(id) || verdicts.length >= TRIAGER_ANSWER_LIMITS.max_verdicts) continue;
    corrections.push({
      code: 'verdict_missing',
      path: 'verdicts',
      message: `${id} had no verdict, so it was recorded as inconclusive.`,
    });
    verdicts.push({ evidence_id: id, verdict: 'inconclusive', note: 'No verdict was given.' });
  }

  let severity = answer.severity;
  const hasSeverityRow = (answer.severity_row_refs ?? []).length > 0;
  if (!hasSeverityRow && severityRank(severity) < severityRank(TRIAGER_SEVERITY_FLOOR)) {
    corrections.push({
      code: 'unsupported_lowering',
      path: 'severity',
      message: `Severity ${severity} is below the floor and cites no row, so it became ${TRIAGER_SEVERITY_FLOOR}.`,
    });
    severity = TRIAGER_SEVERITY_FLOOR;
  } else if (!hasSeverityRow && severity === 'critical') {
    corrections.push({
      code: 'unsupported_critical',
      path: 'severity',
      message: 'Severity critical cites no row, so it became high.',
    });
    severity = 'high';
  }

  const impact =
    answer.impact && withLookedUpTopology(answer.impact, dependencyLookups, corrections);

  // A refuted signal makes no event and joins none, so a join it names is dropped.
  const refutesSignal = verdicts.some(
    ({ evidence_id: id, verdict }) => id === SIGNAL_EVIDENCE_ID && verdict === 'refutes'
  );
  const { join_event_id: joinEventId, join_reason: _joinReason, ...withoutJoin } = answer;
  if (refutesSignal && joinEventId !== undefined) {
    corrections.push({
      code: 'join_on_refuted_signal',
      path: 'join_event_id',
      message: `The signal is refuted, so the join to ${joinEventId} was dropped.`,
    });
  }

  return {
    status: 'valid',
    answer: {
      ...(refutesSignal ? withoutJoin : answer),
      verdicts,
      severity,
      ...(impact ? { impact } : {}),
    },
    corrections,
  };
};

/** `in_topology` comes from the lookups, not the model; a name the map does not hold is also a gap. */
const withLookedUpTopology = (
  impact: NonNullable<TriagerAnswer['impact']>,
  dependencyLookups: Readonly<Record<string, boolean | null>>,
  corrections: ValidationCorrection[]
): NonNullable<TriagerAnswer['impact']> => {
  const gaps = [...impact.gaps];
  const affected = impact.affected.map((entry, index) => {
    const lookedUpName = entry.name.trim();
    // Names come from the model: an own-property read keeps `constructor` from resolving to a prototype member.
    const lookup = Object.hasOwn(dependencyLookups, lookedUpName)
      ? dependencyLookups[lookedUpName]
      : undefined;
    const inTopology = lookup === undefined ? null : lookup;
    if (entry.in_topology !== undefined && entry.in_topology !== inTopology) {
      corrections.push({
        code: 'in_topology_overwritten',
        path: `impact.affected[${index}].in_topology`,
        message: `in_topology of ${entry.name} came from the dependency map lookup, not the answer.`,
      });
    }
    if (
      inTopology === false &&
      gaps.length < TRIAGER_ANSWER_LIMITS.max_gaps &&
      !gaps.some(({ name }) => name === lookedUpName)
    ) {
      gaps.push({
        name: lookedUpName,
        note: 'Seen in the rows, not in the dependency map.',
        evidence_ids: entry.evidence_ids,
      });
    }
    return { ...entry, in_topology: inTopology };
  });
  return { ...impact, affected, gaps };
};
