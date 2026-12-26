/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  MAX_INVESTIGATION_SUMMARY_CHARS,
  buildCleanInvestigationSummary,
  buildInvestigationSummary,
} from './build_investigation_summary';
import { dedupeCoverageGaps } from './dedupe_coverage_gaps';
import type { CurrentRunState } from './types';

const state = (overrides: Partial<CurrentRunState> = {}): CurrentRunState => ({
  runId: 'run-1',
  reportId: 'rpt-1',
  sseCount: 1,
  hasConfirmedHit: true,
  confidence: 0.9,
  titles: ['Hunt: Cloud Accounts (T1078.004)'],
  evidenceLines: ['Tier 2 executed T1078.004 with 2 required-index row(s).'],
  techniques: ['T1078.004'],
  findings: [],
  techniqueNames: { 'T1078.004': 'Cloud Accounts' },
  users: ['escalated-role', 'dev-user'],
  window: { from: '2026-09-08T17:48:43.364Z', to: '2026-10-08T17:48:43.364Z' },
  corroboratedTechniques: ['T1078.004'],
  services: [],
  hasUnnamedIdentityEntity: false,
  hasIocIndicator: false,
  allEventsActionable: false,
  hasProcessBearingEvent: false,
  manualRemediation: [],
  hosts: [
    {
      name: 'WIN-ANALYST01',
      enrolled: true,
      agentId: 'a1',
      capabilities: [],
      capabilitiesSource: 'reported',
    },
  ],
  processSelectors: [],
  evidence: { tier1HitCount: 0, tier2Confirmed: [{ techniqueId: 'T1078.004', rowCount: 2 }] },
  ...overrides,
});

const decided = {
  dismiss: false,
  proposals: [
    {
      subjectKey: 'k1',
      conversationId: 'c1',
      title: 'Isolate host WIN-ANALYST01',
      comment: 'c',
      category: 'respond',
    },
  ],
};

describe('buildInvestigationSummary', () => {
  it('states the outcome with its hit source and window', () => {
    expect(buildInvestigationSummary({ state: state(), decided })).toContain(
      'Outcome: confirmed hit (tier2). Window: 2026-09-08 → 2026-10-08.'
    );
  });

  it('names gaps when a confirmed hit still retired without a full search', () => {
    const unsearched = dedupeCoverageGaps([
      { reason: 'index_not_searched', detail: 'logs-hidden-*' },
    ]);
    const summary = buildInvestigationSummary({ state: state(), decided, unsearched });
    expect(summary).toContain(
      '1 gap left part of the report unsearched; the report is retired without a full search'
    );
    expect(summary).toContain('Not searched: logs-hidden-* (index not searched)');
  });

  it('says a match was not tied to the report when a confirmed hit left only that behind', () => {
    const unsearched = dedupeCoverageGaps([
      { reason: 'unlinked_to_report', detail: 'matched 2 rows', technique_id: 'T1543.002' },
    ]);
    const summary = buildInvestigationSummary({ state: state(), decided, unsearched });
    expect(summary).toContain('1 match could not be tied to the report; the report is retired.');
    expect(summary).toContain('Not tied to the report: T1543.002');
    expect(summary).not.toContain('unsearched');
    expect(summary).not.toContain('Not searched');
  });

  it('lists a match apart from a search that did not run when a confirmed hit left both', () => {
    const unsearched = dedupeCoverageGaps([
      { reason: 'index_not_searched', detail: 'logs-hidden-*' },
      { reason: 'unlinked_to_report', detail: 'matched 2 rows', technique_id: 'T1543.002' },
    ]);
    const summary = buildInvestigationSummary({ state: state(), decided, unsearched });
    expect(summary).toContain(
      '1 gap left part of the report unsearched and 1 match could not be tied to the report; the report is retired without a full search.'
    );
    expect(summary).toContain('Not searched: logs-hidden-* (index not searched)');
    expect(summary).toContain('Not tied to the report: T1543.002');
    expect(summary).not.toContain('matched events not tied to the report');
  });

  it('cuts a long gap list at an item boundary and counts the rest', () => {
    const unsearched = dedupeCoverageGaps(
      Array.from({ length: 60 }, (_value, index) => ({
        reason: 'generation_budget',
        detail: 'never searched',
        technique_id: `T${1000 + index}.001`,
      }))
    );
    const line = buildInvestigationSummary({ state: state(), decided, unsearched })
      .split('\n')
      .find((entry) => entry.startsWith('Not searched: '));

    expect(line).toMatch(
      /^Not searched: T1000\.001 \(generation budget exhausted\), .* \(\+\d+ more\)$/
    );
    expect((line ?? '').length).toBeLessThanOrEqual('Not searched: '.length + 800);
  });

  it('names the corroborated technique with its name', () => {
    expect(buildInvestigationSummary({ state: state(), decided })).toContain(
      'Techniques corroborated: Cloud Accounts (T1078.004)'
    );
  });

  it('lists the full user names', () => {
    expect(buildInvestigationSummary({ state: state(), decided })).toContain(
      'Users: escalated-role, dev-user'
    );
  });

  it('names the implicated identities and says criticality is left to the analyst', () => {
    const summary = buildInvestigationSummary({
      state: state({ services: ['svc-role'] }),
      decided,
    });
    expect(summary).toContain('Services: svc-role');
    expect(summary).toContain(
      'Asset criticality: the identities above are involved in this attack. AlertZero does not change asset criticality. Review their ratings in Entity Analytics if they are out of date.'
    );
  });

  it('adds no criticality note when nothing was confirmed', () => {
    expect(
      buildInvestigationSummary({ state: state({ hasConfirmedHit: false }), decided })
    ).not.toContain('Asset criticality');
  });

  it('adds no criticality note when no user or service is implicated', () => {
    expect(buildInvestigationSummary({ state: state({ users: [] }), decided })).not.toContain(
      'Asset criticality'
    );
  });

  it('words the minted actions as proposed', () => {
    expect(buildInvestigationSummary({ state: state(), decided })).toContain(
      'Packaging: proposed 1 action: Isolate host WIN-ANALYST01'
    );
  });

  it('says dismissed when nothing was proposed', () => {
    expect(
      buildInvestigationSummary({ state: state(), decided: { dismiss: true, proposals: [] } })
    ).toContain('Packaging: dismissed, no proposals');
  });

  it('keeps every evidence line rather than the first five', () => {
    const evidenceLines = Array.from({ length: 12 }, (_, i) => `Evidence line ${i + 1}`);

    expect(
      buildInvestigationSummary({ state: state({ evidenceLines }), decided }).split('\n- ')
    ).toHaveLength(13);
  });

  describe('over the attribute cap', () => {
    const evidenceLines = Array.from(
      { length: 400 },
      (_, i) => `Evidence line ${i + 1} ${'x'.repeat(60)}`
    );
    const summary = buildInvestigationSummary({ state: state({ evidenceLines }), decided });

    it('stays within the cap', () => {
      expect(summary.length).toBeLessThanOrEqual(MAX_INVESTIGATION_SUMMARY_CHARS);
    });

    it('counts the omitted evidence lines', () => {
      expect(summary).toMatch(/\(\+\d+ evidence lines omitted\)/);
    });

    it('never cuts a kept line mid-string with an ellipsis', () => {
      expect(summary).not.toMatch(/…|\.\.\./);
    });

    it('keeps the packaging line ahead of the omitted evidence', () => {
      expect(summary).toContain('Packaging: proposed 1 action');
    });
  });
});

describe('buildInvestigationSummary packaging outcome', () => {
  it.each([
    [
      'every finding was already raised by another Investigation',
      { converged: [{ title: 'Isolate host A' }] },
      'Packaging: no new proposals, 1 already raised by another Investigation (Isolate host A)',
    ],
    [
      'the Proposals look-up failed',
      { mintSuppression: 'check_failed' as const },
      'Packaging: no new proposals, existing proposals could not be checked',
    ],
  ])('says no new proposals when %s', (_label, args, expected) => {
    expect(
      buildInvestigationSummary({
        state: state(),
        decided: { dismiss: false, proposals: [] },
        ...args,
      })
    ).toContain(expected);
  });

  it('does not claim actions were proposed when the look-up failed', () => {
    expect(
      buildInvestigationSummary({
        state: state(),
        decided: { dismiss: false, proposals: [] },
        mintSuppression: 'check_failed',
      })
    ).not.toContain('proposed');
  });

  it('does not claim actions were proposed when every finding converged onto an existing proposal', () => {
    expect(
      buildInvestigationSummary({
        state: state(),
        decided: { dismiss: false, proposals: [] },
        converged: [{ title: 'Isolate host A' }, { title: 'Kill process x' }],
      })
    ).not.toContain('proposed');
  });

  it('counts the findings that converged beside the ones it proposed', () => {
    const summary = buildInvestigationSummary({
      state: state(),
      decided: {
        dismiss: false,
        proposals: [{ title: 'Isolate host B' }] as never,
      },
      converged: [{ title: 'Isolate host A' }],
    });

    expect(summary).toContain('proposed 1 action: Isolate host B');
    expect(summary).toContain('1 already raised by another Investigation (Isolate host A)');
  });

  describe('a rerun that finds its own live proposals', () => {
    // The Investigation stays open with a pending or executing proposal, so the summary must not
    // say it was dismissed: this run created nothing, but nothing was closed either.
    it('says the findings are already open here, and not that the run was dismissed', () => {
      const summary = buildInvestigationSummary({
        state: state(),
        decided: { dismiss: false, proposals: [] },
        alreadyOpen: 2,
      });

      expect(summary).toContain(
        'Packaging: no new proposals, 2 already open on this Investigation'
      );
      expect(summary).not.toContain('dismissed');
    });

    it('still says dismissed for a run that really had nothing to propose', () => {
      expect(
        buildInvestigationSummary({
          state: state(),
          decided: { dismiss: false, proposals: [] },
        })
      ).toContain('Packaging: dismissed, no proposals');
    });

    it('lists what converged elsewhere and what is already open here, together', () => {
      expect(
        buildInvestigationSummary({
          state: state(),
          decided: { dismiss: false, proposals: [] },
          converged: [{ title: 'Isolate host A' }],
          alreadyOpen: 1,
        })
      ).toContain(
        'Packaging: no new proposals, 1 already raised by another Investigation (Isolate host A); 1 already open on this Investigation'
      );
    });

    it('counts them beside the ones it proposed', () => {
      expect(
        buildInvestigationSummary({
          state: state(),
          decided: { dismiss: false, proposals: [{ title: 'Isolate host B' }] as never },
          alreadyOpen: 1,
        })
      ).toContain('proposed 1 action: Isolate host B; 1 already open on this Investigation');
    });
  });

  it('names no titles when the converged proposals have none', () => {
    expect(
      buildInvestigationSummary({
        state: state(),
        decided: { dismiss: false, proposals: [] },
        converged: [{}, {}],
      })
    ).toContain('Packaging: no new proposals, 2 already raised by another Investigation');
  });

  it('says the Investigation was left open when a dismissal was held for a pending proposal', () => {
    expect(
      buildInvestigationSummary({
        state: state(),
        decided: { dismiss: true, proposals: [] },
        dismissHold: 'open_proposal',
      })
    ).toContain(
      'Packaging: no new proposals, left open for a pending proposal from an earlier run'
    );
  });
});

describe('buildCleanInvestigationSummary', () => {
  it('says the Investigation was left open when a pending proposal holds it', () => {
    expect(buildCleanInvestigationSummary({ inputs: {}, dismissHold: 'open_proposal' })).toContain(
      'left open for a pending proposal'
    );
  });

  it('describes an inconclusive execution as inconclusive rather than 0 rows', () => {
    expect(
      buildCleanInvestigationSummary({
        inputs: {
          behaviors: [
            {
              technique_id: 'T1110.003',
              confidence: 0.9,
              validated_esql: 'FROM logs-aws.cloudtrail-* | LIMIT 5',
              execution: {
                executed: true,
                row_count: 0,
                hit: false,
                inconclusive_reason: 'rows_unclassifiable',
              },
            },
          ],
        },
      })
    ).toContain('T1110.003 (inconclusive)');
  });

  it('keeps the row count of a behavior whose match was not tied to the report', () => {
    expect(
      buildCleanInvestigationSummary({
        inputs: {
          behaviors: [
            {
              technique_id: 'T1543.002',
              confidence: 0.9,
              validated_esql: 'FROM logs-* | LIMIT 5',
              execution: {
                executed: true,
                row_count: 12,
                hit: false,
                inconclusive_reason: 'unlinked_to_report',
              },
            },
          ],
        },
      })
    ).toContain('T1543.002 (12 rows, not tied to the report)');
  });

  it('states a clean outcome', () => {
    expect(buildCleanInvestigationSummary({ inputs: {} })).toContain('Outcome: no confirmed hits.');
  });

  it('names the report title when it was loaded', () => {
    expect(
      buildCleanInvestigationSummary({
        inputs: {},
        reportContext: { title: 'Sign-in watch bulletin' },
      })
    ).toContain('Report: Sign-in watch bulletin');
  });

  it('lists the executed behaviors with their row counts', () => {
    expect(
      buildCleanInvestigationSummary({
        inputs: {
          behaviors: [
            {
              technique_id: 'T1110.003',
              technique_name: 'Password Spraying',
              confidence: 0.9,
              validated_esql: 'FROM logs-aws.cloudtrail-* | LIMIT 5',
              execution: { executed: true, row_count: 0, hit: false },
            },
          ],
        },
      })
    ).toContain('Behaviors executed: Password Spraying (T1110.003) (0 rows)');
  });

  it('says dismissed', () => {
    expect(buildCleanInvestigationSummary({ inputs: {} })).toContain(
      'Packaging: dismissed, no proposals'
    );
  });
});

describe('buildCleanInvestigationSummary for a retired run', () => {
  const unsearched = dedupeCoverageGaps([
    { reason: 'unknown_technique_id', detail: 'T9999', technique_id: 'T9999' },
  ]);

  it('says the report retired without a full search instead of that nothing matched', () => {
    const summary = buildCleanInvestigationSummary({ inputs: {}, retired: true, unsearched });
    expect(summary).toContain(
      'Outcome: no confirmed hits, but 1 gap left part of the report unsearched; the report is retired without a full search.'
    );
    expect(summary).toContain('Not searched: T9999 (unknown technique id)');
    expect(summary).not.toContain('Nothing in this environment matched');
  });

  it('drops the count and the section when no gaps arrived', () => {
    const summary = buildCleanInvestigationSummary({ inputs: {}, retired: true });
    expect(summary).toContain(
      'Outcome: no confirmed hits, but part of the report could not be searched; the report is retired without a full search.'
    );
    expect(summary).not.toContain('Not searched:');
  });

  it('keeps the whole summary inside the CE cap with 100 gaps', () => {
    const many = dedupeCoverageGaps(
      Array.from({ length: 100 }, (_, index) => ({
        reason: 'unknown_technique_id',
        detail: `T${9000 + index}`,
        technique_id: `T${9000 + index}`,
      }))
    );
    const summary = buildCleanInvestigationSummary({ inputs: {}, retired: true, unsearched: many });
    expect(summary.length).toBeLessThanOrEqual(10_000);
    expect(summary).toContain('at least 100 gaps');
  });
});
