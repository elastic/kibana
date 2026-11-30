/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export interface ClassifyVerdict {
  alertId: string;
  classification: string;
  confidenceScore?: number;
  rationale?: string;
  contributingFactors?: string[];
}

export interface ClassifyOutput {
  verdicts: ClassifyVerdict[];
  missingAlertIds: string[];
  truePositiveCount?: number;
  falsePositiveCount?: number;
  inconclusiveCount?: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const nonEmptyString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined;

const finiteNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

const stringList = (value: unknown): string[] | undefined =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : undefined;

const parseVerdict = (entry: unknown): ClassifyVerdict | undefined => {
  if (!isRecord(entry)) return undefined;
  const alertId = nonEmptyString(entry.alert_id);
  const classification = nonEmptyString(entry.classification);
  if (alertId === undefined || classification === undefined) return undefined;
  return {
    alertId,
    classification,
    confidenceScore: finiteNumber(entry.confidence_score),
    rationale: typeof entry.rationale === 'string' ? entry.rationale : undefined,
    contributingFactors: stringList(entry.contributing_factors),
  };
};

/**
 * Reads the output of the batch's `classify_alerts` step. Anything that is not an object is
 * `undefined`; a malformed verdict entry (no alert id or classification) is dropped, never guessed.
 */
export const parseClassifyOutput = (output: unknown): ClassifyOutput | undefined => {
  if (!isRecord(output)) return undefined;
  const { verdicts, missing_alert_ids: missingAlertIds } = output;

  return {
    verdicts: Array.isArray(verdicts)
      ? verdicts.flatMap((entry) => {
          const verdict = parseVerdict(entry);
          return verdict ? [verdict] : [];
        })
      : [],
    missingAlertIds: (stringList(missingAlertIds) ?? []).filter((id) => id.length > 0),
    truePositiveCount: finiteNumber(output.true_positive_count),
    falsePositiveCount: finiteNumber(output.false_positive_count),
    inconclusiveCount: finiteNumber(output.inconclusive_count),
  };
};

/** Every alert id a classify output lists: the ones with a verdict and the ones that were missing. */
export const classifiedAlertIds = ({ verdicts, missingAlertIds }: ClassifyOutput): string[] => [
  ...new Set([...verdicts.map(({ alertId }) => alertId), ...missingAlertIds]),
];
