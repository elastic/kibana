/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Phase, ReportClass } from '../types';

/**
 * The report plan for one stack (design v1 §1): 5 R-ioc, 5 R-beh, 5 R-confirm,
 * 4 R-decoy — 19 reports per phase. Arm A/B of R-beh and the decoy (bcd) split follow v5.
 */
export interface ReportPlanEntry {
  runKey: string;
  reportClass: ReportClass;
  chain?: string;
}

export const REPORT_CLASSES_BY_CHAIN: Record<string, ReportClass> = {
  'bits-mshta': 'R-ioc',
  'cloud-identity': 'R-ioc',
  'linux-curl': 'R-ioc',
  'encoded-powershell': 'R-ioc',
  'wmi-lateral': 'R-ioc',
};

export const PHASES: Phase[] = ['E0', 'E+', 'E-'];

/**
 * Per-hunt Playwright budget (one coordinator run incl. Tier 2 model calls),
 * exported so the budget test can size the suite timeout from the fixture
 * count without importing playwright.config.ts (which requires live env).
 */
export const PER_HUNT_MS = 60_000;
export const HUNT_REPORTS_PER_PHASE = 19;

/**
 * Phases run in a fixed order on one stack per (model, rep): E0, then E+,
 * then E- (design v3 phase topology).
 */
export const phaseOrder = (): readonly Phase[] => PHASES;

/**
 * Controls (design v3): C1 corpus gate, C2 leak audit, C3a tier2_when
 * recording, C3b SUT nothing_searched invariant. Any C1/C2/C3a failure makes
 * the cell INVALID.
 */
export type ControlId = 'C1' | 'C2' | 'C3a' | 'C3b';

export interface ControlFailure {
  control: ControlId;
  detail: string;
}

/**
 * C3b: incomplete:nothing_searched iff tier1.status == no_searchable_terms AND
 * no Tier 2 behaviour executed. A violation is a SUT finding, reported
 * separately from the metrics. The harness derives the gap presence from the
 * same inputs the coordinator used, so this is an equivalence check, not a
 * restatement.
 */
export const nothingSearchedInvariantHolds = (run: {
  tier1_status: string;
  behaviours: Array<{ executed: boolean }>;
  nothingSearchedReported: boolean;
}): boolean => {
  const expected =
    run.tier1_status === 'no_searchable_terms' && !run.behaviours.some((b) => b.executed);
  return expected === run.nothingSearchedReported;
};

/**
 * C1 corpus gate: after seeding E0 alone, the suite must not have added any
 * alert to the space. The eval spec waits one interval of the slowest enabled
 * detection rule after the E0 bulk (`refresh: wait_for`), then counts once,
 * before any report is ingested: a rule scheduled just before the bulk may
 * write its alerts a few minutes later, and counting immediately would miss
 * them (see `corpusGateWait`). The gate is relative to the pre-run
 * count so a shared endpoint with pre-existing alerts (233 on one shared
 * endpoint at time of writing) still passes: only alerts the clean corpus
 * itself adds invalidate the run. A count that drops (pre-existing alerts
 * expiring or being deleted) passes. This helper formats the assertion.
 */
export const corpusGateAlertsDeltaMustBeZero = (
  alertsBefore: number,
  alertsAfter: number
): ControlFailure | null =>
  alertsAfter <= alertsBefore
    ? null
    : {
        control: 'C1',
        detail: `E0 seeded ${
          alertsAfter - alertsBefore
        } new alerts on top of the ${alertsBefore} pre-existing ones, expected none`,
      };

/**
 * C2 leak audit gate (design v1): R-beh text must contain no host/user/IoC
 * token present in E+. Evaluated over the report text and the seeded docs.
 */
export const leakAuditTokens = (seededDocTexts: string[], extraTokens: string[] = []): string[] => {
  const tokens = new Set<string>();
  for (const text of seededDocTexts) {
    for (const m of text.matchAll(/\bhost\.name[":\s]+([A-Za-z0-9._-]+)/g)) tokens.add(m[1]);
    for (const m of text.matchAll(/\buser\.name[":\s]+([A-Za-z0-9._\\-]+)/g)) tokens.add(m[1]);
  }
  // Seeded IoCs (sinkhole zones, payload hashes): an R-beh narrative carrying
  // one leaks exact Tier 1 evidence into the behaviour-only recall measurement.
  for (const t of extraTokens) tokens.add(t);
  return [...tokens];
};

export const leakAuditHolds = (rBehText: string, ePlusTokens: string[]): ControlFailure | null => {
  const leaked = ePlusTokens.filter((t) => t.length > 3 && rBehText.includes(t));
  return leaked.length === 0
    ? null
    : { control: 'C2', detail: `R-beh text leaks E+ tokens: ${leaked.join(', ')}` };
};

/** One detection-rule interval as the detection engine reports it, e.g. `5m`, `1h`, `30s`. */
export type RuleInterval = string;

export const DEFAULT_RULE_INTERVAL_MS = 5 * 60_000;
export const MAX_RULE_INTERVAL_MS = 15 * 60_000;

const INTERVAL_UNIT_MS: Record<string, number> = {
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
};

/**
 * Parses a detection-engine rule interval (`<n><unit>`, unit s/m/h/d) into
 * milliseconds, or null when the value is missing or not in that shape.
 */
export const parseRuleIntervalMs = (interval: RuleInterval | undefined): number | null => {
  const match = /^(\d+)([smhd])$/.exec(interval?.trim() ?? '');
  if (!match) return null;
  return Number(match[1]) * INTERVAL_UNIT_MS[match[2]];
};

export interface CorpusGateWait {
  ms: number;
  reason: string;
}

/**
 * How long the C1 gate waits between the E0 seed and the alert count: one
 * interval of the slowest enabled detection rule, so a rule scheduled just
 * before the bulk still gets to write its alerts before they are counted.
 * The wait falls back to 5m when no interval parses (a guess would be shorter
 * than the rule that matters) and is capped at 15m so a day-long rule cannot
 * stall the sweep. No enabled rule means nothing can write alerts: no wait.
 */
export const corpusGateWait = (enabledIntervals: readonly RuleInterval[]): CorpusGateWait => {
  if (enabledIntervals.length === 0) {
    return { ms: 0, reason: 'no enabled detection rule in the space' };
  }
  const parsed = enabledIntervals
    .map((interval) => parseRuleIntervalMs(interval))
    .filter((ms): ms is number => ms !== null);
  if (parsed.length === 0) {
    return {
      ms: DEFAULT_RULE_INTERVAL_MS,
      reason: `${enabledIntervals.length} enabled rule(s) with no parsable interval, using the 5m fallback`,
    };
  }
  const longest = Math.max(...parsed);
  const capped = Math.min(longest, MAX_RULE_INTERVAL_MS);
  const capNote =
    longest > MAX_RULE_INTERVAL_MS ? ` (capped from ${Math.round(longest / 60_000)}m)` : '';
  return {
    ms: capped,
    reason: `longest enabled rule interval ${Math.round(capped / 60_000)}m${capNote}`,
  };
};
