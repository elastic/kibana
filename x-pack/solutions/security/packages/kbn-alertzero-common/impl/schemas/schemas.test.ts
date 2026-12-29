/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SYSTEM_SECURITY_WATCH_IDS } from '../../constants';
import { createCatalogWatchPlaceholder } from '../watches/watch_helpers';
import { RULE_TUNING_DEFAULT_EXTRAS } from '../worker_settings';
import type { Watch } from '.';
import {
  CandidatesRequestBody,
  GetWatchResponse,
  HuntBehaviorRequestBody,
  HuntBehaviorResponse,
  HuntCoordinatorResult,
  HuntScope,
  ListWatchesResponse,
  RuleTuningWorkerExtras,
  UpdateWorkerRequestBody,
  Worker,
  WorkerSettings,
  WorkerSettingsWrite,
} from '.';

// The catalog placeholders are what the watches routes actually return for a not-installed
// Watch, so they are the right input for the response schemas.
const CATALOG_WATCHES = SYSTEM_SECURITY_WATCH_IDS.map(createCatalogWatchPlaceholder);

describe('CandidatesRequestBody', () => {
  it('defaults lookback_days to 30', () => {
    expect(CandidatesRequestBody.parse({}).lookback_days).toBe(30);
  });

  it('keeps an explicit lookback_days', () => {
    expect(CandidatesRequestBody.parse({ lookback_days: 14 }).lookback_days).toBe(14);
  });

  it.each([0, 3651])('rejects lookback_days %d', (lookbackDays) => {
    expect(CandidatesRequestBody.safeParse({ lookback_days: lookbackDays }).success).toBe(false);
  });
});

describe('AlertZero schema smoke tests', () => {
  it('parses catalog watches through ListWatchesResponse', () => {
    const result = ListWatchesResponse.parse({ watches: CATALOG_WATCHES });
    expect(result.watches).toHaveLength(SYSTEM_SECURITY_WATCH_IDS.length);
    result.watches.forEach((watch: Watch) => {
      expect(watch.tags).toContain('watch');
      expect(watch.managed).toBe(true);
    });
  });

  it('parses individual catalog watches through GetWatchResponse', () => {
    for (const watch of CATALOG_WATCHES) {
      const result = GetWatchResponse.parse({ watch });
      expect(result.watch.id).toBe(watch.id);
    }
  });

  it('parses a live Worker without Worker-specific settings', () => {
    const workerBody = {
      id: 'system-security-hunt-continuous-threat-hunt',
      name: 'Continuous Threat Hunt',
      watchIds: ['system-security-watch-hunt'],
      enabled: false,
      lastRun: null,
      state: 'paused',
      settings: {
        workerId: 'system-security-hunt-continuous-threat-hunt',
        autonomy: 'manual',
      },
      settingsRevision: null,
      workflowId: null,
      blockingReasons: [],
    };
    const worker = Worker.parse(workerBody);

    expect(WorkerSettings.parse(worker.settings)).toEqual(worker.settings);
    expect(worker.settings).toEqual({
      workerId: 'system-security-hunt-continuous-threat-hunt',
      autonomy: 'manual',
    });
    expect(worker.workflowId).toBeNull();
    expect(
      Worker.parse({ ...workerBody, workflowId: 'opaque-installed-workflow' }).workflowId
    ).toBe('opaque-installed-workflow');
    const { workflowId, ...withoutWorkflowId } = workerBody;
    expect(workflowId).toBeNull();
    expect(Worker.safeParse(withoutWorkflowId).success).toBe(false);
  });

  it('rejects unknown top-level settings keys but leaves extras open on the wire', () => {
    expect(
      WorkerSettings.safeParse({
        workerId: 'system-security-dark-continuous-threat-hunt',
        autonomy: 'manual',
        unknownField: true,
      }).success
    ).toBe(false);
    expect(WorkerSettingsWrite.safeParse({ analysisWindowDays: 7 }).success).toBe(false);

    // Per-Worker strictness is applied by the complete schema, not the generic wire schema.
    expect(
      WorkerSettings.safeParse({
        workerId: 'system-security-detection-rule-tuning',
        autonomy: 'manual',
        scheduleInterval: '2h',
        extras: RULE_TUNING_DEFAULT_EXTRAS,
      }).success
    ).toBe(true);
    expect(WorkerSettingsWrite.safeParse({ extras: { anything: true } }).success).toBe(true);
  });

  it('closes the Detection-owned Rule Tuning extras', () => {
    expect(RuleTuningWorkerExtras.safeParse({}).success).toBe(false);
    expect(
      RuleTuningWorkerExtras.safeParse({ ...RULE_TUNING_DEFAULT_EXTRAS, extra: 1 }).success
    ).toBe(false);
    expect(RuleTuningWorkerExtras.safeParse(RULE_TUNING_DEFAULT_EXTRAS).success).toBe(true);
  });

  it.each(['analysisWindowDays', 'fpCountThreshold', 'fpRateThresholdPct'] as const)(
    'rejects Rule Tuning extras missing %s',
    (missing) => {
      const incomplete: Record<string, number> = { ...RULE_TUNING_DEFAULT_EXTRAS };
      delete incomplete[missing];

      expect(RuleTuningWorkerExtras.safeParse(incomplete).success).toBe(false);
    }
  );

  // Each field: a non-integer, one below its floor, one above its ceiling.
  it.each([
    ['analysisWindowDays', [7.5, 0, 31]],
    ['fpCountThreshold', [1.5, 1, 101]],
    ['fpRateThresholdPct', [50.5, -1, 101]],
  ] as const)('rejects out-of-range %s', (field, values) => {
    for (const value of values) {
      expect(
        RuleTuningWorkerExtras.safeParse({ ...RULE_TUNING_DEFAULT_EXTRAS, [field]: value }).success
      ).toBe(false);
    }
  });

  it.each([
    [2, 100],
    [100, 0],
  ])('accepts fpCountThreshold %s and fpRateThresholdPct %s at the bounds', (count, rate) => {
    expect(
      RuleTuningWorkerExtras.safeParse({
        ...RULE_TUNING_DEFAULT_EXTRAS,
        fpCountThreshold: count,
        fpRateThresholdPct: rate,
      }).success
    ).toBe(true);
  });

  it('rejects leftover top-level settings fields on the update body', () => {
    expect(
      UpdateWorkerRequestBody.safeParse({
        settingsRevision: 1,
        autonomyLevel: 'assisted',
      }).success
    ).toBe(false);
    expect(
      UpdateWorkerRequestBody.safeParse({
        settingsRevision: 1,
        settings: { autonomy: 'assisted' },
      }).success
    ).toBe(true);
  });
});

describe('HuntBehaviorRequestBody excluded_iocs', () => {
  it('parses an optional excluded_iocs array', () => {
    expect(
      HuntBehaviorRequestBody.parse({
        text: 'report body',
        excluded_iocs: [{ type: 'ip', value: '169.254.169.254' }],
      }).excluded_iocs
    ).toEqual([{ type: 'ip', value: '169.254.169.254' }]);
  });
});

describe('actionable_indices_note durability', () => {
  // Assert the value: non-strict Zod strips an undeclared key and still returns success.
  const longNote = 'n'.repeat(10_000);

  it('accepts a HuntScope note longer than 2048 characters', () => {
    expect(longNote.length).toBeGreaterThan(2048);
    expect(
      HuntScope.parse({
        status: 'ok',
        resolution: 'universe',
        index_patterns: ['logs-*'],
        missing: [],
        report_matches: [],
        actionable_indices_note: longNote,
        actionable_indices: [],
        window: { from: '2026-01-01T00:00:00.000Z', to: '2026-01-31T00:00:00.000Z' },
        row_limit: 25,
      }).actionable_indices_note
    ).toBe(longNote);
  });

  it('accepts a HuntCoordinatorResult note longer than 2048 characters', () => {
    expect(
      HuntCoordinatorResult.parse({
        status: 'tier1_only',
        run_id: 'run-1',
        index_patterns: ['logs-*'],
        tier2_targets: [],
        tier2_target_sources: [],
        report_intent_targets: [],
        actionable_indices_note: longNote,
        actionable_indices: [],
        tier1: {
          tier: 1,
          status: 'no_environment_hits',
          has_confirmed_hit: false,
          searched_iocs: 0,
          searched_techniques: 0,
          resolved_iocs: [],
          resolved_techniques: [],
          time_range: { from: 'now-24h', to: 'now' },
          counts: {
            total_hits: 0,
            returned_hits: 0,
            affected_hosts: 0,
            affected_users: 0,
          },
          hits: [],
          affected_assets: { hosts: [], users: [], services: [] },
          per_index: [],
        },
        message: 'ok',
        next_step: 'stop',
        has_confirmed_hit: false,
        completeness: 'complete',
        completed_successfully: true,
      }).actionable_indices_note
    ).toBe(longNote);
  });
});

describe('HuntCoordinatorResult excluded_report_iocs', () => {
  const baseResult = {
    status: 'tier1_only' as const,
    run_id: 'run-1',
    index_patterns: ['logs-*'],
    tier2_targets: [],
    tier2_target_sources: [],
    report_intent_targets: [],
    actionable_indices: [],
    tier1: {
      tier: 1 as const,
      status: 'no_environment_hits' as const,
      has_confirmed_hit: false,
      searched_iocs: 0,
      searched_techniques: 0,
      resolved_iocs: [],
      resolved_techniques: [],
      time_range: { from: 'now-24h', to: 'now' },
      counts: {
        total_hits: 0,
        returned_hits: 0,
        affected_hosts: 0,
        affected_users: 0,
      },
      hits: [],
      affected_assets: { hosts: [], users: [], services: [] },
      per_index: [],
    },
    message: 'ok',
    next_step: 'none',
    has_confirmed_hit: false,
    completeness: 'complete' as const,
    completed_successfully: true,
    headline: 'headline',
    narrative: 'narrative',
  };

  it('parses excluded_report_iocs with a positive count', () => {
    expect(
      HuntCoordinatorResult.parse({
        ...baseResult,
        excluded_report_iocs: { count: 7 },
      }).excluded_report_iocs
    ).toEqual({ count: 7 });
  });

  // The result is validated whole when it is stored, so a bound on a gap string would turn one
  // long gap into a failed hunt. Gap text is truncated where it is rendered instead.
  it('accepts a gap whose technique_id is a long string the model emitted', () => {
    const techniqueId =
      'T1059.001 - COMMAND AND SCRIPTING INTERPRETER: POWERSHELL (ENCODED COMMAND)';
    expect(techniqueId.length).toBeGreaterThan(64);
    expect(
      HuntCoordinatorResult.safeParse({
        ...baseResult,
        completeness: 'incomplete_final',
        incomplete: [
          {
            reason: 'unknown_technique_id',
            technique_id: techniqueId,
            detail: `${techniqueId} is not in the ATT&CK catalog, so it was never searched for.`,
          },
        ],
      }).success
    ).toBe(true);
  });

  it('accepts a gap whose detail embeds a long report artifact', () => {
    expect(
      HuntCoordinatorResult.safeParse({
        ...baseResult,
        completeness: 'incomplete_final',
        incomplete: [
          {
            reason: 'collapsed',
            technique_id: 'T1105',
            detail: `its report artifacts (https://example.test/${'a'.repeat(
              2048
            )}) were searched by the query for T1071`,
          },
        ],
      }).success
    ).toBe(true);
  });

  // Both route results carry a behavior's unlinked_match with the bounds the finding stores, so
  // the hunt drops one outside them before the stored result is validated whole.
  describe("a behavior's unlinked_match", () => {
    const unlinkedMatch = {
      hosts: ['build-host'],
      users: ['svc-deploy'],
      hits: [{ id: 'doc-1', index: 'logs-endpoint.events.process-default', fields: {} }],
    };
    const tier2With = (match: unknown) => ({
      status: 'behaviors_proposed' as const,
      behaviors: [
        {
          technique_id: 'T1053.005',
          evidence_quote: 'a scheduled task',
          llm_confidence: 0.8,
          confidence: 0.8,
          technique_name: 'Scheduled Task',
          reference: 'https://attack.mitre.org/techniques/T1053/005/',
          tactic_ids: ['TA0003'],
          validated_esql: 'FROM logs-* | WHERE true',
          title: 'Hunt: Scheduled Task (T1053.005)',
          severity: 'medium' as const,
          risk_score: 47,
          execution: {
            executed: true,
            row_count: 1,
            hit: false,
            inconclusive_reason: 'unlinked_to_report' as const,
          },
          unlinked_match: match,
        },
      ],
      indexed_behaviors: [],
      next_step: 'none',
      has_hit: false,
    });
    const routeResults = [
      [
        'hunt coordinator',
        (match: unknown) => {
          const parsed = HuntCoordinatorResult.safeParse({
            ...baseResult,
            tier2: { ...tier2With(match), tier: 2 },
          });
          return { success: parsed.success, behavior: parsed.data?.tier2?.behaviors[0] };
        },
      ],
      [
        'Behavior Hunt',
        (match: unknown) => {
          const parsed = HuntBehaviorResponse.safeParse(tier2With(match));
          return { success: parsed.success, behavior: parsed.data?.behaviors[0] };
        },
      ],
    ] as const;

    it.each(routeResults)(
      'on the %s result, keeps it and bounds hosts and rows',
      (_route, parse) => {
        expect({
          kept: parse(unlinkedMatch).behavior?.unlinked_match,
          hostNameOver512: parse({ hosts: ['h'.repeat(513)] }).success,
          moreThan10Rows: parse({
            hits: Array.from({ length: 11 }, (_, i) => ({ id: `doc-${i}`, index: 'logs-x' })),
          }).success,
        }).toEqual({ kept: unlinkedMatch, hostNameOver512: false, moreThan10Rows: false });
      }
    );
  });

  describe('unconfirmed_sse', () => {
    const entries = (count: number) =>
      Array.from({ length: count }, (_, i) => ({
        attachment_id: `sse-${i}`,
        data: { unconfirmed_technique_id: `T10${i}` },
      }));

    const parseWith = (count: number) =>
      HuntCoordinatorResult.safeParse({ ...baseResult, unconfirmed_sse: entries(count) });

    it('keeps 20 entries and rejects a 21st', () => {
      expect({
        kept: parseWith(20).data?.unconfirmed_sse,
        twentyFirstAccepted: parseWith(21).success,
      }).toEqual({ kept: entries(20), twentyFirstAccepted: false });
    });
  });
});
