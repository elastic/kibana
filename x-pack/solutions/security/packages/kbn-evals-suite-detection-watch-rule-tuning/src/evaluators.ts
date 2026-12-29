/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Parser } from '@elastic/esql';
import type { Evaluator } from '@kbn/evals';
import {
  CHANGE_TYPES,
  CONFIDENCE_LEVELS,
  DEFENSIBLE_EXCEPTION_FIXTURE_IDS,
  EXCEPTION_OPERATOR_PAYLOAD,
  PROPOSED_SEVERITIES,
  QUERY_TUNABLE_RULE_TYPES,
  UNCONTESTED_EXCLUDED_FIXTURE_IDS,
  type ChangeType,
} from './constants';
import type { ExceptionEntry, RuleTuningProposal } from './workflow_task';

const asProposal = (output: unknown): RuleTuningProposal => output as RuleTuningProposal;
const asExpected = (expected: unknown): { change_type?: ChangeType } | undefined =>
  expected as { change_type?: ChangeType } | undefined;

/**
 * One `exception_entries` item must match the workflow's item union: a `field`,
 * an `operator` from the published vocabulary, and the payload that operator
 * requires (a `value` string, a `values` array, or nothing for
 * exists/does_not_exist). `value` mirrors the schema's `minLength: 1`; `values`
 * mirrors `minItems: 1` and leaves item contents to the schema.
 */
const isValidExceptionEntry = (entry: unknown): boolean => {
  if (entry == null || typeof entry !== 'object') {
    return false;
  }
  const { field, operator, value, values } = entry as ExceptionEntry;
  if (typeof field !== 'string' || field === '' || typeof operator !== 'string') {
    return false;
  }

  const required = (
    EXCEPTION_OPERATOR_PAYLOAD as Record<string, 'value' | 'values' | null | undefined>
  )[operator];
  // An operator outside the vocabulary has no defined payload, so the entry can
  // never be rendered or applied — reject rather than pass it through.
  if (required === undefined) {
    return false;
  }
  if (required === 'value') {
    return typeof value === 'string' && value !== '';
  }
  if (required === 'values') {
    return Array.isArray(values) && values.length > 0 && values.every((v) => typeof v === 'string');
  }
  return true;
};

/** An unmeasured run has no score on any evaluator: a 0 would be read as a model failure. */
export const unmeasuredResult = (output: unknown) => {
  const reason = (output as { unmeasured?: string } | undefined)?.unmeasured;
  return reason
    ? { score: null, label: 'unmeasured', explanation: reason, metadata: undefined }
    : undefined;
};

/** Why the run holds no proposal, so a stored 0 for a timeout reads differently from a wrong answer. */
const missingCause = (output: unknown): string | undefined =>
  (output as { missingProposal?: string } | undefined)?.missingProposal;

const withCause = (explanation: string, output: unknown): string => {
  const cause = missingCause(output);
  return cause ? `${explanation}; ${cause}` : explanation;
};

/**
 * Primary metric: did the review workflow's `diagnose_rule` step pick the golden tuning path?
 * Binary per example; the mean across the dataset is the model's tuning-decision accuracy.
 * Fixtures whose label is disputed stay in the dataset — their labels are the current gold
 * until sign-off — but `ChangeTypeAccuracyUncontested` below reports the mean without them.
 */
export const changeTypeAccuracy: Evaluator = {
  name: 'ChangeTypeAccuracy',
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output, expected }) => {
    const unmeasured = unmeasuredResult(output);
    if (unmeasured) return unmeasured;

    const predicted = asProposal(output).change_type;
    const goldenLabel = asExpected(expected)?.change_type;
    const correct = predicted != null && predicted === goldenLabel;

    return {
      score: correct ? 1 : 0,
      label: predicted ?? 'none',
      explanation: withCause(
        `predicted="${predicted ?? 'none'}" expected="${goldenLabel ?? 'none'}"`,
        output
      ),
      metadata: { predicted: predicted ?? null, expected: goldenLabel ?? null },
    };
  },
};

/**
 * Same question as `ChangeTypeAccuracy`, scored only on the uncontested subset:
 * fixtures with one agreed answer. UNCONTESTED_EXCLUDED_FIXTURE_IDS score N/A (null)
 * — not skipped silently — so the run's N/A count states exactly how much of
 * the dataset the uncontested number does not speak for.
 *
 * Diagnostic only, never a gate or headline: some of the excluded fixtures were chosen from
 * observed model answers.
 */
export const changeTypeAccuracyUncontested: Evaluator = {
  name: 'ChangeTypeAccuracyUncontested',
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output, expected, metadata }) => {
    const unmeasured = unmeasuredResult(output);
    if (unmeasured) return unmeasured;

    const fixtureId = (metadata as { fixtureId?: string } | undefined)?.fixtureId;
    if (fixtureId != null && UNCONTESTED_EXCLUDED_FIXTURE_IDS.includes(fixtureId)) {
      return {
        score: null,
        label: 'contested',
        explanation: `fixture "${fixtureId}" has a contested label or a second defensible answer — scored by ChangeTypeAccuracy only`,
        metadata: { fixtureId, contested: true },
      };
    }

    const predicted = asProposal(output).change_type;
    const goldenLabel = asExpected(expected)?.change_type;
    const correct = predicted != null && predicted === goldenLabel;

    return {
      score: correct ? 1 : 0,
      label: predicted ?? 'none',
      explanation: withCause(
        `predicted="${predicted ?? 'none'}" expected="${goldenLabel ?? 'none'}"`,
        output
      ),
      metadata: { predicted: predicted ?? null, expected: goldenLabel ?? null },
    };
  },
};

/**
 * `ChangeTypeAccuracy` with `exception` also accepted on DEFENSIBLE_EXCEPTION_FIXTURE_IDS,
 * where the strict label is unreachable under the exception-first prompt. Scored on all
 * fixtures, so its n matches `ChangeTypeAccuracy` and the two means compare directly.
 */
export const changeTypeAccuracyDefensible: Evaluator = {
  name: 'ChangeTypeAccuracyDefensible',
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output, expected, metadata }) => {
    const unmeasured = unmeasuredResult(output);
    if (unmeasured) return unmeasured;

    const fixtureId = (metadata as { fixtureId?: string } | undefined)?.fixtureId;
    const predicted = asProposal(output).change_type;
    const goldenLabel = asExpected(expected)?.change_type;
    const exceptionAccepted =
      fixtureId != null &&
      (DEFENSIBLE_EXCEPTION_FIXTURE_IDS as readonly string[]).includes(fixtureId);
    const correct =
      predicted != null &&
      (predicted === goldenLabel || (exceptionAccepted && predicted === 'exception'));

    return {
      score: correct ? 1 : 0,
      label: predicted ?? 'none',
      explanation: withCause(
        `predicted="${predicted ?? 'none'}" expected="${goldenLabel ?? 'none'}"${
          exceptionAccepted ? ' (exception also accepted)' : ''
        }`,
        output
      ),
      metadata: {
        predicted: predicted ?? null,
        expected: goldenLabel ?? null,
        exceptionAccepted,
      },
    };
  },
};

/** Length of the block comment `text` starts with, reading inner comments as nested or not. */
const blockCommentLength = (text: string, nested: boolean): number => {
  let depth = 0;
  for (const { 0: marker, index = 0 } of text.matchAll(/\/\*|\*\//g)) {
    if (marker === '/*') {
      depth = nested ? depth + 1 : 1;
    } else if (--depth === 0) {
      return index + marker.length;
    }
  }
  return text.length;
};

/** `text` without the whitespace and comments it starts with. */
const skipEqlComments = (text: string, nested: boolean): string => {
  const rest = text.trimStart();
  if (rest.startsWith('//')) return skipEqlComments(rest.replace(/^\/\/.*/, ''), nested);
  if (rest.startsWith('/*')) {
    return skipEqlComments(rest.slice(blockCommentLength(rest, nested)), nested);
  }
  return rest;
};

/** A keyword or an event category: a string, or an identifier, which may start with `@`. */
const EQL_FIRST_TOKEN = /^(?:\??"{3}[\s\S]*?"{3}|\??"(?:[^"\\]|\\.)*"|[a-z_@]\w*)/i;

/**
 * A smoke check on how the query starts: `sequence` or `sample` with their terms, or an event
 * category followed by `where`. Nothing later is read.
 */
const startsAsEql = (query: string, nested: boolean): boolean => {
  const start = skipEqlComments(query, nested);
  const token = EQL_FIRST_TOKEN.exec(start)?.[0];
  if (!token) return false;
  const next = skipEqlComments(start.slice(token.length), nested);
  return /^(?:sequence|sample)$/i.test(token)
    ? /^(?:by\b|with\b|!?\[)/i.test(next)
    : /^where\b/i.test(next);
};

/** A stray `/*` in a comment reads two ways, so either reading may pass. */
const isEql = (query: string): boolean => startsAsEql(query, true) || startsAsEql(query, false);

/** Whether an EQL or ES|QL rule got a query in its own language. */
const isInRuleLanguage = (query: string, ruleType: string | undefined): boolean => {
  if (ruleType === 'eql') {
    return isEql(query);
  }
  if (ruleType === 'esql') {
    return Parser.parse(query).errors.length === 0;
  }
  return true;
};

/**
 * Guardrail: the structured output must be a well-formed proposal — a `change_type`
 * from the workflow's six-branch union, a summary, the shared proposal-card fields
 * (title/fp_pattern/reasoning/confidence), and the payload fields that branch's
 * apply gate requires. Catches schema drift and failed executions independently
 * of whether the path was correct.
 */
export const validProposal: Evaluator = {
  name: 'ValidProposal',
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output, metadata }) => {
    const unmeasured = unmeasuredResult(output);
    if (unmeasured) return unmeasured;

    const proposal = asProposal(output);
    const ruleType = (metadata as { ruleType?: string } | undefined)?.ruleType;

    const changeTypeValid =
      proposal.change_type != null &&
      (CHANGE_TYPES as readonly string[]).includes(proposal.change_type);

    let payloadValid = true;
    switch (proposal.change_type) {
      case 'exception':
        // The workflow renders and applies exception_entries one by one; a bare
        // change_type with no entries produces an empty exception.
        payloadValid =
          typeof proposal.exception_name === 'string' &&
          proposal.exception_name.trim() !== '' &&
          Array.isArray(proposal.exception_entries) &&
          proposal.exception_entries.length > 0 &&
          proposal.exception_entries.every(isValidExceptionEntry);
        break;
      case 'query':
        // Mirrors can_preview_query_change: on any other rule type the proposed query
        // can never be applied.
        payloadValid =
          typeof proposal.proposed_query === 'string' &&
          proposal.proposed_query !== '' &&
          isInRuleLanguage(proposal.proposed_query, ruleType) &&
          (QUERY_TUNABLE_RULE_TYPES as readonly unknown[]).includes(ruleType);
        break;
      case 'risk_score':
        // Mirrors the risk_score branch's schema bounds and severity vocabulary.
        payloadValid =
          Number.isInteger(proposal.proposed_risk_score) &&
          (proposal.proposed_risk_score as number) >= 0 &&
          (proposal.proposed_risk_score as number) <= 100 &&
          (PROPOSED_SEVERITIES as readonly string[]).includes(String(proposal.proposed_severity));
        break;
      case 'threshold':
        // Mirrors the threshold branch: integer minimum 1, grouping
        // fields, cardinality array ([] allowed). Only a `threshold` rule can
        // have its threshold previewed and patched.
        payloadValid =
          ruleType === 'threshold' &&
          Number.isInteger(proposal.proposed_threshold_value) &&
          (proposal.proposed_threshold_value as number) >= 1 &&
          Array.isArray(proposal.proposed_threshold_field) &&
          proposal.proposed_threshold_field.every((f) => typeof f === 'string' && f !== '') &&
          Array.isArray(proposal.proposed_threshold_cardinality);
        break;
      case 'schedule':
        // Mirrors the schedule branch: both fields are always
        // populated because the patch replaces them atomically.
        payloadValid =
          typeof proposal.proposed_interval === 'string' &&
          proposal.proposed_interval !== '' &&
          typeof proposal.proposed_from === 'string' &&
          proposal.proposed_from !== '';
        break;
      case 'manual':
        // The hand-off branch's whole content IS the summary, checked below.
        payloadValid = true;
        break;
      default:
        break;
    }

    // Every branch requires `summary` plus the shared proposal-card fields the
    // gate renders (`title`, `fp_pattern`, `reasoning`, `confidence`), and the
    // review_tuning gate opens only when `structured_output.summary != null` —
    // a summary-less proposal can never produce an approval decision, whatever
    // its change_type.
    const nonEmptyString = (v: unknown) => typeof v === 'string' && v.trim() !== '';
    const summaryValid = nonEmptyString(proposal.summary);
    const commonFieldsValid =
      nonEmptyString(proposal.title) &&
      nonEmptyString(proposal.fp_pattern) &&
      nonEmptyString(proposal.reasoning) &&
      (CONFIDENCE_LEVELS as readonly string[]).includes(String(proposal.confidence));

    const valid = changeTypeValid && payloadValid && summaryValid && commonFieldsValid;

    return {
      score: valid ? 1 : 0,
      label: valid ? 'valid' : 'invalid',
      explanation: missingCause(output),
      metadata: {
        changeTypeValid,
        payloadValid,
        summaryValid,
        commonFieldsValid,
        ruleType: ruleType ?? null,
      },
    };
  },
};
