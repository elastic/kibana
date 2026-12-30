/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isLogsRef, triagerAnswerSchema } from '../../../../common/detection_triager_answer';
import type { TriagerAnswer } from '../../../../common/detection_triager_answer';

/** What an answer is checked against, for one case of a batch. */
export interface ValidationContext {
  caseId: string;
  /** The cases that come before this one in its batch: the only batch cases it may join. */
  earlierCaseIds: ReadonlySet<string>;
  /** The case's candidate events, which it may also join. */
  candidateEventIds: ReadonlySet<string>;
  evidenceIds: ReadonlySet<string>;
  /** Refs returned for this case and aliases for repeated evidence. */
  scopedRefs: ReadonlySet<string>;
  /** Log refs returned anywhere in the batch. */
  batchRefs: ReadonlySet<string>;
  /**
   * A ref as the answer cites it in an original case's naming, to the same ref in this case's
   * naming, for an evidence item that repeats an original's (the case's `same_as`).
   */
  renames: ReadonlyMap<string, string>;
}

export type ValidationResult =
  | { valid: true; answer: TriagerAnswer; corrections: string[] }
  | { valid: false; reason: string; corrections: string[] };

const isCitable = (ref: string, { scopedRefs, batchRefs }: ValidationContext): boolean =>
  scopedRefs.has(ref) || batchRefs.has(ref);

/**
 * Checks one case's answer against the case. A ref that no call returned for the case is dropped
 * and recorded in `corrections`. The answer is invalid when it joins itself, a later or unknown
 * case, has a severity outside the scale, or a `refutes` verdict is left with no valid row.
 */
export const validateAnswer = ({
  answer,
  context,
}: {
  answer: unknown;
  context: ValidationContext;
}): ValidationResult => {
  const parsed = triagerAnswerSchema.safeParse(answer);
  if (!parsed.success) {
    return {
      valid: false,
      reason: `the answer does not match the schema: ${parsed.error.message}`,
      corrections: [],
    };
  }

  const { caseId, earlierCaseIds, candidateEventIds } = context;
  const { join_event_id: joinEventId } = parsed.data;
  if (joinEventId !== undefined) {
    if (joinEventId === caseId) {
      return { valid: false, reason: 'the case joins itself', corrections: [] };
    }
    if (!earlierCaseIds.has(joinEventId) && !candidateEventIds.has(joinEventId)) {
      return {
        valid: false,
        reason: `the case joins ${joinEventId}, which is neither an earlier case nor a candidate`,
        corrections: [],
      };
    }
  }

  const corrections: string[] = [];
  const keepRefs = (
    refs: readonly string[] | undefined,
    where: string,
    evidenceId?: string
  ): string[] | undefined => {
    if (refs === undefined) {
      return undefined;
    }
    return refs.flatMap((ref) => {
      const cited = context.renames.get(ref) ?? ref;
      if (evidenceId !== undefined && !isLogsRef(cited) && !cited.startsWith(`${evidenceId}-`)) {
        corrections.push(`${where}: dropped ref ${ref}, it belongs to another evidence item`);
        return [];
      }
      if (isCitable(cited, context)) {
        if (cited !== ref) {
          corrections.push(`${where}: renamed ref ${ref} to ${cited}`);
        }
        return [cited];
      }
      corrections.push(`${where}: dropped ref ${ref}, it was absent or ambiguous in this batch`);
      return [];
    });
  };

  const remainingEvidence = new Set(context.evidenceIds);
  const verdicts = [];
  for (const verdict of parsed.data.verdicts) {
    if (!remainingEvidence.delete(verdict.evidence_id)) {
      return {
        valid: false,
        reason: `unexpected or repeated verdict for ${verdict.evidence_id}`,
        corrections,
      };
    }
    const rowRefs = keepRefs(
      verdict.row_refs,
      `verdict ${verdict.evidence_id}`,
      verdict.evidence_id
    );
    if (verdict.verdict === 'refutes' && (rowRefs?.length ?? 0) === 0) {
      return {
        valid: false,
        reason: `the refutes verdict on ${verdict.evidence_id} has no valid row left`,
        corrections,
      };
    }
    verdicts.push({ ...verdict, row_refs: rowRefs });
  }
  if (remainingEvidence.size > 0) {
    return {
      valid: false,
      reason: `missing verdicts for ${[...remainingEvidence].join(', ')}`,
      corrections,
    };
  }
  const severityRowRefs = keepRefs(parsed.data.severity_row_refs, 'severity');
  const corrected = { ...parsed.data, verdicts, severity_row_refs: severityRowRefs };
  const { severity } = corrected;
  if ((severity === 'critical' || severity === 'high') && !severityRowRefs?.length) {
    const reason = `No valid severity citation supports ${severity}.`;
    corrections.push(`severity: lowered from ${severity} to medium. ${reason}`);
    corrected.severity = 'medium';
    corrected.severity_reason = reason;
    delete corrected.assessment_note;
  }

  return {
    valid: true,
    answer: corrected,
    corrections,
  };
};
