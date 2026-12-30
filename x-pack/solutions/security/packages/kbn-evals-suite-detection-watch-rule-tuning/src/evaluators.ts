/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Parser } from '@elastic/esql';
import dateMath from '@kbn/datemath';
import { fromKueryExpression, type KueryNode } from '@kbn/es-query';
import type { Evaluator } from '@kbn/evals';
import moment from 'moment';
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

const nonEmptyString = (v: unknown): boolean => typeof v === 'string' && v.trim() !== '';

/**
 * One `exception_entries` item must match the workflow's item union: a `field`,
 * an `operator` from the published vocabulary, and the payload that operator
 * requires (a `value` string, a `values` array, or nothing for
 * exists/does_not_exist). `values` needs at least one item. Blank strings are
 * refused because they match nothing an analyst saw.
 */
const isValidExceptionEntry = (entry: unknown): boolean => {
  if (entry == null || typeof entry !== 'object') {
    return false;
  }
  const { field, operator, value, values } = entry as ExceptionEntry;
  if (!nonEmptyString(field) || typeof operator !== 'string') {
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
    return nonEmptyString(value);
  }
  if (required === 'values') {
    return Array.isArray(values) && values.length > 0 && values.every(nonEmptyString);
  }
  return true;
};

/**
 * `exists`, or a glob every non-empty value satisfies: `*`, with at most one `?` (one required
 * character). `?` alone or `??*` still leave values out.
 */
const matchesAnyValue = ({ operator, value }: ExceptionEntry): boolean => {
  if (operator === 'exists') {
    return true;
  }
  const glob = operator === 'matches' ? String(value).trim() : '';
  return /^[*?]+$/.test(glob) && glob.includes('*') && glob.indexOf('?') === glob.lastIndexOf('?');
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

export const withCause = (explanation: string, output: unknown): string => {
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
 * Diagnostic only, never a gate or headline: it leaves out every `manual` fixture, so it does not
 * measure that path.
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
 * where the evidence also supports an exception. Scored on all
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

/**
 * Every offset where a token may follow the whitespace and comments at `froms`. Whether EQL
 * block comments nest is ambiguous to read, so one may end at any later closing marker.
 */
const tokenStarts = (query: string, froms: number[]): number[] => {
  const seen = new Set(froms);
  const starts: number[] = [];
  // Closing markers from here on are already in `seen`.
  let endsAddedFrom = query.length;
  for (const from of seen) {
    const skip = /(?:\s|\/\/[^\r\n]*)*/y;
    skip.lastIndex = from;
    skip.exec(query);
    const at = skip.lastIndex;
    if (!query.startsWith('/*', at)) {
      starts.push(at);
    } else {
      let end = query.indexOf('*/', at + 2);
      for (; end !== -1 && end < endsAddedFrom; end = query.indexOf('*/', end + 1)) {
        seen.add(end + 2);
      }
      endsAddedFrom = Math.min(endsAddedFrom, at + 2);
    }
  }
  return starts;
};

/**
 * A smoke check on how the query starts: `sequence` or `sample` with their terms, or an event
 * category (a string, or an identifier, which may start with `@`) followed by `where`.
 */
const isEql = (query: string): boolean => {
  const keywordEnds: number[] = [];
  const categoryEnds: number[] = [];
  for (const start of tokenStarts(query, [0])) {
    const firstToken = /\??"{3}[\s\S]*?"{3,5}|\??"(?:[^"\\]|\\.)*"|[a-z_@]\w*/iy;
    firstToken.lastIndex = start;
    const token = firstToken.exec(query)?.[0];
    if (token) {
      const ends = /^(?:sequence|sample)$/i.test(token) ? keywordEnds : categoryEnds;
      ends.push(start + token.length);
    }
  }
  const follows = (ends: number[], next: RegExp): boolean =>
    tokenStarts(query, ends).some((at) => {
      next.lastIndex = at;
      return next.test(query);
    });
  return follows(keywordEnds, /by\b|with\b|\[/iy) || follows(categoryEnds, /where\b/iy);
};

const isBareWildcard = (node: KueryNode): boolean =>
  node.type === 'wildcard' && node.value.replaceAll('@kuery-wildcard@', '') === '';

/** Blank text, `*`, `*:*` and combinations of them filter nothing out. */
const matchesEveryEvent = (node: KueryNode): boolean => {
  if (node.function === 'or') {
    return node.arguments.some(matchesEveryEvent);
  }
  if (node.function === 'and') {
    return node.arguments.every(matchesEveryEvent);
  }
  if (node.function !== 'is') {
    return false;
  }
  const [field, value] = node.arguments;
  return (field.value === null || isBareWildcard(field)) && isBareWildcard(value);
};

const isKql = (query: string): boolean => {
  try {
    fromKueryExpression(query);
    return true;
  } catch {
    return false;
  }
};

/** KQL that parses and leaves some events out. */
const isNarrowingKql = (query: string): boolean => {
  try {
    return !matchesEveryEvent(fromKueryExpression(query));
  } catch {
    return false;
  }
};

const isEsql = (query: string): boolean => Parser.parse(query).errors.length === 0;

/**
 * Whether the rule got a query in its own language: EQL, ES|QL, or KQL for every other type.
 * KQL reads bare words as free text, so text that passes the EQL or ES|QL check is refused too.
 * Lucene syntax that also parses as KQL is not detected.
 */
const isInRuleLanguage = (query: string, ruleType: string | undefined): boolean => {
  if (ruleType === 'eql') {
    return isEql(query);
  }
  if (ruleType === 'esql') {
    return isEsql(query);
  }
  return isKql(query) && !isEql(query) && !isEsql(query);
};

/** An interval Kibana alerting accepts. */
const isInterval = (v: unknown): boolean => typeof v === 'string' && /^[1-9][0-9]*[smhd]$/.test(v);

/** Date math relative to now that resolves to the past: a later start leaves nothing to look back on. */
const isLookbackStart = (v: unknown): boolean => {
  if (typeof v !== 'string' || !v.startsWith('now')) {
    return false;
  }
  const now = new Date();
  const start = dateMath.parse(v, { forceNow: now });
  return start !== undefined && start.isValid() && start.valueOf() < now.valueOf();
};

/** Every day of a leap cycle, so that months and years take each of their lengths. */
const SAMPLE_DAYS = Array.from({ length: 1461 }, (_, day) => Date.UTC(2025, 0, 1 + day));

/** Calendar math in UTC, so the result does not depend on where this runs. */
const utcMoment = Object.assign(
  (at?: moment.MomentInput) => moment.utc(at),
  moment
) as typeof moment;

/**
 * Whether each run searches back at least to the previous one, whenever it runs. Rounding only
 * moves the start earlier and can move it by nothing, so the shortest lookback is the unrounded one.
 */
const coversInterval = (interval: string, from: string): boolean => {
  const unit = interval.slice(-1) as 's' | 'm' | 'h' | 'd';
  const needed = moment.duration(Number(interval.slice(0, -1)), unit).asMilliseconds();
  const unrounded = from.replace(/\/\w+/g, '');
  return SAMPLE_DAYS.every((now) => {
    const start = dateMath.parse(unrounded, { forceNow: new Date(now), momentInstance: utcMoment });
    return start !== undefined && now - start.valueOf() >= needed;
  });
};

const isCardinalityItem = (item: unknown): boolean => {
  const { field, value } = (item ?? {}) as { field?: unknown; value?: unknown };
  return nonEmptyString(field) && Number.isInteger(value) && (value as number) >= 0;
};

// Mirrors the threshold branch: integer minimum 1, grouping
// fields, cardinality array ([] allowed). Only a `threshold` rule can
// have its threshold previewed and patched.
const isValidThreshold = (
  proposal: ReturnType<typeof asProposal>,
  ruleType: string | undefined
): boolean => {
  return (
    ruleType === 'threshold' &&
    Number.isInteger(proposal.proposed_threshold_value) &&
    (proposal.proposed_threshold_value as number) >= 1 &&
    Array.isArray(proposal.proposed_threshold_field) &&
    proposal.proposed_threshold_field.every(nonEmptyString) &&
    Array.isArray(proposal.proposed_threshold_cardinality) &&
    proposal.proposed_threshold_cardinality.every(isCardinalityItem)
  );
};

/**
 * Whether the payload of the proposal's branch is well formed for the rule type. Says nothing about
 * what the change would match: a match-all query or exception is well formed here.
 */
export const isValidPayload = (
  proposal: ReturnType<typeof asProposal>,
  ruleType: string | undefined
): boolean => {
  switch (proposal.change_type) {
    case 'exception':
      // The workflow renders and applies exception_entries one by one; a bare
      // change_type with no entries produces an empty exception.
      return (
        Array.isArray(proposal.exception_entries) &&
        proposal.exception_entries.length > 0 &&
        proposal.exception_entries.every(isValidExceptionEntry)
      );
    case 'query':
      // Mirrors can_preview_query_change: on any other rule type the proposed query
      // can never be applied.
      return (
        nonEmptyString(proposal.proposed_query) &&
        isInRuleLanguage(proposal.proposed_query as string, ruleType) &&
        (QUERY_TUNABLE_RULE_TYPES as readonly unknown[]).includes(ruleType)
      );
    case 'risk_score':
      // Mirrors the risk_score branch's schema bounds and severity vocabulary.
      return (
        Number.isInteger(proposal.proposed_risk_score) &&
        (proposal.proposed_risk_score as number) >= 0 &&
        (proposal.proposed_risk_score as number) <= 100 &&
        (PROPOSED_SEVERITIES as readonly string[]).includes(String(proposal.proposed_severity))
      );
    case 'threshold':
      return isValidThreshold(proposal, ruleType);
    case 'schedule':
      // Mirrors the schedule branch: both fields are always
      // populated because the patch replaces them atomically.
      return isInterval(proposal.proposed_interval) && isLookbackStart(proposal.proposed_from);
    case 'manual':
      // The hand-off branch's whole content IS the summary, checked below.
      return true;
    default:
      return true;
  }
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

    // Well formed, leaves something out and, for a schedule, leaves no time unsearched. Entries are
    // ANDed, so an exception narrows as long as one of them does.
    const narrows = (): boolean => {
      if (proposal.change_type === 'exception') {
        return (
          nonEmptyString(proposal.exception_name) &&
          !proposal.exception_entries?.every(matchesAnyValue)
        );
      }
      if (proposal.change_type === 'schedule') {
        return coversInterval(proposal.proposed_interval ?? '', proposal.proposed_from ?? '');
      }
      if (proposal.change_type !== 'query' || ruleType === 'eql' || ruleType === 'esql') {
        return true;
      }
      return isNarrowingKql(proposal.proposed_query ?? '');
    };
    const payloadValid = isValidPayload(proposal, ruleType) && narrows();

    // Every branch requires `summary` plus the shared proposal-card fields the
    // gate renders (`title`, `fp_pattern`, `reasoning`, `confidence`), and the
    // review_tuning gate opens only when `structured_output.summary != null` —
    // a summary-less proposal can never produce an approval decision, whatever
    // its change_type.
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
