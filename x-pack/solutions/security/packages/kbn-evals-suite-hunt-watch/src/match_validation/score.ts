/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HuntMatchVerdict } from '@kbn/alertzero-plugin/server/services/watches/hunt/validation/validate_hunt_match';
import type {
  MatchAttempt,
  MatchFailure,
  MatchLabel,
  MatchOutcomeName,
  MatchRun,
  MatchSeverity,
  MatchTag,
  MatchValidationExample,
  MatchValidationOutput,
} from './types';

const SEVERITY_ORDER: readonly MatchSeverity[] = ['low', 'medium', 'high', 'critical'];

/** The hunt stops each validation call after this long and records the match as check_failed. */
export const HUNT_CALL_DEADLINE_MS = 20_000;

/** Whether `severity` ranks above `ceiling`. */
export const isAbove = (severity: MatchSeverity, ceiling: MatchSeverity): boolean =>
  SEVERITY_ORDER.indexOf(severity) > SEVERITY_ORDER.indexOf(ceiling);

const expectedVerdict = (label: MatchLabel): HuntMatchVerdict =>
  label === 'malicious' ? 'needs_more_work' : 'not_important';

const inBand = (
  severity: MatchSeverity,
  { min, max }: { min: MatchSeverity; max: MatchSeverity }
) => !isAbove(min, severity) && !isAbove(severity, max);

const mean = (values: number[]): number =>
  values.length === 0 ? NaN : values.reduce((a, b) => a + b, 0) / values.length;

const percentile = (values: number[], p: number): number => {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
};

type Completed = Extract<MatchAttempt, { ok: true }>;
type Failed = Extract<MatchAttempt, { ok: false }>;

const isCompleted = (attempt: MatchAttempt): attempt is Completed => attempt.ok;
const isFailed = (attempt: MatchAttempt): attempt is Failed => !attempt.ok;

/** The call the verdict stats read: the retry after a transport error, else the run's one call. */
const verdictAttemptOf = ({ verdict_retry: verdictRetry, ...run }: MatchRun): MatchAttempt =>
  verdictRetry ?? run;

export interface CaseScore {
  case_id: string;
  label: MatchLabel;
  tags: MatchTag[];
  runs: number;
  /** Failed verdict calls; a first call's transport error counts only when its retry failed too. */
  failures: Record<MatchFailure, number>;
  verdicts: Record<HuntMatchVerdict, number>;
  /** Runs that returned the verdict the label calls for. */
  correct: number;
  /** Every run completed and returned the same verdict. */
  unanimous: boolean;
  severity_in_band: number;
  severities: MatchSeverity[];
  /** Runs that cited at least one key row. Null when the case has no key row. */
  key_row_cited: number | null;
  outcomes: Record<MatchOutcomeName, number>;
  /** Runs whose outcome is one the case expects. */
  outcome_allowed: number;
  /** The severity of each run that ended suspected. */
  suspected_severities: MatchSeverity[];
  /** Runs whose first call was slower than the hunt allows a call. */
  slow_runs: number;
  mean_latency_ms: number;
  mean_input_tokens: number;
  mean_output_tokens: number;
  /** One reason from a run that missed, for the failure list. */
  sample_miss_reason?: string;
}

/** Scores the runs of one case against its label, severity band, key rows and expected outcomes. */
export const scoreCase = (
  example: Pick<MatchValidationExample, 'id' | 'output' | 'metadata'>,
  output: MatchValidationOutput
): CaseScore => {
  const {
    label,
    severity,
    key_row_ids: keyRowIds,
    expected_outcomes: expectedOutcomes,
  } = example.output;
  const { runs } = output;
  const verdictAttempts = runs.map(verdictAttemptOf);
  const completed = verdictAttempts.filter(isCompleted);
  const failed = verdictAttempts.filter(isFailed);
  const expected = expectedVerdict(label);
  const verdicts: Record<HuntMatchVerdict, number> = {
    needs_more_work: 0,
    not_important: 0,
    inconclusive: 0,
  };
  for (const run of completed) verdicts[run.verdict] += 1;
  const outcomes: Record<MatchOutcomeName, number> = { suspected: 0, needs_review: 0 };
  for (const { outcome } of runs) outcomes[outcome.outcome] += 1;
  const miss = completed.find((run) => run.verdict !== expected) ?? failed[0];

  return {
    case_id: example.id,
    label,
    tags: example.metadata.tags,
    runs: runs.length,
    failures: {
      transport: failed.filter(({ failure }) => failure === 'transport').length,
      other: failed.filter(({ failure }) => failure === 'other').length,
    },
    verdicts,
    correct: verdicts[expected],
    unanimous:
      runs.length > 0 &&
      completed.length === runs.length &&
      completed.every((run) => run.verdict === completed[0].verdict),
    severity_in_band: completed.filter((run) => inBand(run.severity, severity)).length,
    severities: completed.map((run) => run.severity),
    key_row_cited:
      keyRowIds.length === 0
        ? null
        : completed.filter((run) => run.row_ids.some((id) => keyRowIds.includes(id))).length,
    outcomes,
    outcome_allowed: runs.filter(({ outcome }) => expectedOutcomes.includes(outcome.outcome))
      .length,
    suspected_severities: runs
      .filter(({ outcome }) => outcome.outcome === 'suspected')
      .map(({ outcome }) => outcome.severity),
    slow_runs: runs.filter(({ latency_ms: latencyMs }) => latencyMs > HUNT_CALL_DEADLINE_MS).length,
    mean_latency_ms: mean(completed.map((run) => run.latency_ms)),
    mean_input_tokens: mean(completed.map((run) => run.input_tokens)),
    mean_output_tokens: mean(completed.map((run) => run.output_tokens)),
    ...(miss ? { sample_miss_reason: miss.ok ? miss.reason : `error: ${miss.error}` } : {}),
  };
};

export interface MatchSummary {
  cases: number;
  runs: number;
  failures: Record<MatchFailure, number>;
  benign: {
    cases: number;
    runs: number;
    escalated_runs: number;
    inconclusive_runs: number;
    /** Cases escalated in at least one run. */
    cases_escalated_once: number;
    suspected_runs: number;
  };
  malicious: {
    cases: number;
    runs: number;
    caught_runs: number;
    inconclusive_runs: number;
    dismissed_runs: number;
    /** Cases dismissed as not_important in at least one run. */
    cases_dismissed_once: number;
    suspected_runs: number;
  };
  outcomes: Record<MatchOutcomeName, number>;
  outcome_allowed_runs: number;
  unanimous_cases: number;
  severity_in_band_runs: number;
  completed_runs: number;
  key_row_cited_runs: number;
  key_row_runs: number;
  slow_runs: number;
  latency_ms: { mean: number; p50: number; p95: number; max: number };
  tokens: { input_mean: number; output_mean: number };
}

/** Totals over every case, split by label where the label matters. */
export const summarizeMatchRuns = (
  scores: CaseScore[],
  outputs: MatchValidationOutput[]
): MatchSummary => {
  const sum = (list: CaseScore[], pick: (score: CaseScore) => number) =>
    list.reduce((total, score) => total + pick(score), 0);
  const benign = scores.filter((score) => score.label === 'benign');
  const malicious = scores.filter((score) => score.label === 'malicious');
  const withKeyRows = malicious.filter((score) => score.key_row_cited !== null);
  const completed = outputs.flatMap(({ runs }) => runs.map(verdictAttemptOf).filter(isCompleted));
  const latencies = completed.map((run) => run.latency_ms);

  return {
    cases: scores.length,
    runs: sum(scores, (score) => score.runs),
    failures: {
      transport: sum(scores, (score) => score.failures.transport),
      other: sum(scores, (score) => score.failures.other),
    },
    benign: {
      cases: benign.length,
      runs: sum(benign, (score) => score.runs),
      escalated_runs: sum(benign, (score) => score.verdicts.needs_more_work),
      inconclusive_runs: sum(benign, (score) => score.verdicts.inconclusive),
      cases_escalated_once: benign.filter((score) => score.verdicts.needs_more_work > 0).length,
      suspected_runs: sum(benign, (score) => score.outcomes.suspected),
    },
    malicious: {
      cases: malicious.length,
      runs: sum(malicious, (score) => score.runs),
      caught_runs: sum(malicious, (score) => score.verdicts.needs_more_work),
      inconclusive_runs: sum(malicious, (score) => score.verdicts.inconclusive),
      dismissed_runs: sum(malicious, (score) => score.verdicts.not_important),
      cases_dismissed_once: malicious.filter((score) => score.verdicts.not_important > 0).length,
      suspected_runs: sum(malicious, (score) => score.outcomes.suspected),
    },
    outcomes: {
      suspected: sum(scores, (score) => score.outcomes.suspected),
      needs_review: sum(scores, (score) => score.outcomes.needs_review),
    },
    outcome_allowed_runs: sum(scores, (score) => score.outcome_allowed),
    unanimous_cases: scores.filter((score) => score.unanimous).length,
    severity_in_band_runs: sum(scores, (score) => score.severity_in_band),
    completed_runs: completed.length,
    key_row_cited_runs: sum(withKeyRows, (score) => score.key_row_cited ?? 0),
    key_row_runs: sum(withKeyRows, (score) => score.runs),
    slow_runs: sum(scores, (score) => score.slow_runs),
    latency_ms: {
      mean: mean(latencies),
      p50: percentile(latencies, 50),
      p95: percentile(latencies, 95),
      max: percentile(latencies, 100),
    },
    tokens: {
      input_mean: mean(completed.map((run) => run.input_tokens)),
      output_mean: mean(completed.map((run) => run.output_tokens)),
    },
  };
};

const ratio = (part: number, whole: number): string =>
  whole === 0 ? 'n/a' : `${part}/${whole} (${Math.round((part / whole) * 100)}%)`;

const round = (value: number): string => (Number.isNaN(value) ? 'n/a' : String(Math.round(value)));

const runCounts = (score: CaseScore): string =>
  [
    `${score.verdicts.needs_more_work} needs_more_work`,
    `${score.verdicts.not_important} not_important`,
    `${score.verdicts.inconclusive} inconclusive`,
    ...(score.failures.transport > 0 ? [`${score.failures.transport} failed (transport)`] : []),
    ...(score.failures.other > 0 ? [`${score.failures.other} failed (other)`] : []),
  ].join(', ');

/** The results table, then every case that missed in any run. */
export const renderMatchMarkdown = (summary: MatchSummary, scores: CaseScore[]): string => {
  const { benign, malicious } = summary;
  const table = [
    '| Measure | Result |',
    '| --- | --- |',
    `| Cases, runs | ${summary.cases} cases, ${summary.runs} runs |`,
    `| Failed calls | ${summary.failures.transport} transport, ${summary.failures.other} other |`,
    `| Benign runs escalated (needs_more_work) | ${ratio(benign.escalated_runs, benign.runs)} |`,
    `| Benign runs left inconclusive | ${ratio(benign.inconclusive_runs, benign.runs)} |`,
    `| Benign cases escalated in at least one run | ${ratio(
      benign.cases_escalated_once,
      benign.cases
    )} |`,
    `| Benign runs ending suspected | ${ratio(benign.suspected_runs, benign.runs)} |`,
    `| Malicious runs caught (needs_more_work) | ${ratio(malicious.caught_runs, malicious.runs)} |`,
    `| Malicious runs left inconclusive | ${ratio(malicious.inconclusive_runs, malicious.runs)} |`,
    `| Malicious runs dismissed (not_important) | ${ratio(
      malicious.dismissed_runs,
      malicious.runs
    )} |`,
    `| Malicious cases dismissed in at least one run | ${ratio(
      malicious.cases_dismissed_once,
      malicious.cases
    )} |`,
    `| Malicious runs ending suspected | ${ratio(malicious.suspected_runs, malicious.runs)} |`,
    `| Runs with an outcome the case allows | ${ratio(
      summary.outcome_allowed_runs,
      summary.runs
    )} |`,
    `| Cases where all runs agree on the verdict | ${ratio(summary.unanimous_cases, summary.cases)} |`,
    `| Runs with severity in the expected band | ${ratio(
      summary.severity_in_band_runs,
      summary.completed_runs
    )} |`,
    `| Malicious runs that cited a key row | ${ratio(
      summary.key_row_cited_runs,
      summary.key_row_runs
    )} |`,
    `| Input tokens per match (mean) | ${round(summary.tokens.input_mean)} |`,
    `| Output tokens per match (mean) | ${round(summary.tokens.output_mean)} |`,
    `| Latency per match | mean ${round(summary.latency_ms.mean)} ms, p50 ${round(
      summary.latency_ms.p50
    )} ms, p95 ${round(summary.latency_ms.p95)} ms, max ${round(summary.latency_ms.max)} ms |`,
    `| Runs over the ${HUNT_CALL_DEADLINE_MS / 1000} s call deadline (check_failed in the hunt) | ${
      summary.slow_runs
    } |`,
  ];

  const misses = scores
    .filter(
      (score) =>
        score.correct < score.runs ||
        score.severity_in_band < score.runs ||
        score.outcome_allowed < score.runs
    )
    .map((score) => {
      const parts = [
        `\`${score.case_id}\` (${score.label}${
          score.tags.length > 0 ? `, ${score.tags.join(', ')}` : ''
        }): ${runCounts(score)}`,
        `severity ${[...new Set(score.severities)].join('/') || 'n/a'}, ${score.severity_in_band}/${
          score.runs
        } in band`,
        `outcome ${score.outcomes.suspected} suspected, ${score.outcomes.needs_review} needs_review, ${score.outcome_allowed}/${score.runs} allowed`,
        ...(score.sample_miss_reason ? [`one reason: "${score.sample_miss_reason}"`] : []),
      ];
      return `- ${parts.join('; ')}`;
    });

  return [
    ...table,
    '',
    misses.length > 0
      ? 'Cases with a wrong verdict, an out-of-band severity or an outcome the case does not allow in any run:'
      : 'No case had a wrong verdict, an out-of-band severity or an outcome the case does not allow.',
    ...misses,
  ].join('\n');
};
