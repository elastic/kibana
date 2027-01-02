/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildLabels } from '../datasets/labels';
import { createCleanValidityEvaluator } from '../evaluators/clean_validity';
import {
  METRICS_EXAMPLE_COUNT,
  createFalseHitRateEvaluator,
  createSeededHitRecallTier1Evaluator,
  createSeededHitRecallTier2Evaluator,
  createUntiedMatchOnCleanDataEvaluator,
  createUntiedMatchRecallEvaluator,
} from '../evaluators/recall_false_hits';
import type { HuntRunRecord } from '../evaluators/run_record';
import { loadManifest, loadSamples } from '../fixtures/load_corpus';
import type { CoordinatorRun, Phase } from '../types';
import {
  buildExamples,
  c3aFailure,
  c3bHolds,
  cellKey,
  assertEveryHuntMeasured,
  foreignHitIds,
  leakAuditFailures,
  missingOutputReason,
  toInvalidRecord,
  toRunRecord,
  type ControlFailure,
} from './examples';
import { wireToCoordinatorRun } from './wire_adapter';
import type { ReportSpec } from '../fixtures/report_documents';
import { HUNT_REPORTS_PER_PHASE, PHASES } from './phases';

const labels = buildLabels({ manifest: loadManifest(), samples: loadSamples() });
interface Buckets {
  noise: string[];
  twinChanged: string[];
  twinRetained: string[];
  fixture: string[];
}
const emptyBuckets = (): Buckets => ({ noise: [], twinChanged: [], twinRetained: [], fixture: [] });
const buckets: Record<Phase, Buckets> = {
  E0: emptyBuckets(),
  'E+': emptyBuckets(),
  'E-': emptyBuckets(),
};

const SEEDED_INDEX = `.ds-${labels.seededStreams[0]}-default-2026.10.09-000001`;

const cleanRun: CoordinatorRun = {
  tier1_status: 'no_environment_hits',
  behaviours: [],
  completeness: 'complete',
};

const spec = (runKey: string, reportClass: ReportSpec['reportClass'] = 'R-ioc') => ({
  runKey,
  reportClass,
  sampleBase: '00140285',
});

/** 19 reports x 3 phases, every cell with a valid E0-clean-looking run. */
const fullRecords = (): HuntRunRecord[] =>
  PHASES.flatMap((phase) =>
    Array.from({ length: HUNT_REPORTS_PER_PHASE }, (_, i) =>
      toRunRecord(spec(`R-ioc[${i}]`), phase, `id-${phase}-${i}`, cleanRun)
    )
  );

const evaluators = () => [
  createSeededHitRecallTier1Evaluator(),
  createSeededHitRecallTier2Evaluator(),
  createFalseHitRateEvaluator(),
  createCleanValidityEvaluator(),
];

describe('buildExamples', () => {
  it('emits exactly METRICS_EXAMPLE_COUNT examples for a full run', () => {
    expect(METRICS_EXAMPLE_COUNT).toBe(57);
    expect(
      buildExamples({ records: fullRecords(), labels, buckets, failures: [], c3b: true })
    ).toHaveLength(57);
  });

  it('throws instead of shrinking the denominator when a cell is missing', () => {
    expect(() =>
      buildExamples({ records: fullRecords().slice(1), labels, buckets, failures: [], c3b: true })
    ).toThrow(/expected 57 examples, got 56/);
  });

  it('holds a limited sweep to its own count', () => {
    const records = fullRecords().slice(0, 6);
    const build = (some: HuntRunRecord[]) =>
      buildExamples({ records: some, labels, buckets, failures: [], c3b: true, expectedCount: 6 });
    expect(build(records)).toHaveLength(6);
    expect(() => build(records.slice(1))).toThrow(/expected 6 examples, got 5/);
  });

  it('attaches only the control failures whose cells include the example', () => {
    const failures: ControlFailure[] = [
      { control: 'C3a', detail: 'd', cells: [cellKey('E+', 'R-ioc[0]')] },
    ];
    const examples = buildExamples({
      records: fullRecords(),
      labels,
      buckets,
      failures,
      c3b: false,
    });
    const hit = examples.find((e) => e.output.phase === 'E+' && e.output.runKey === 'R-ioc[0]');
    const miss = examples.find((e) => e.output.phase === 'E0' && e.output.runKey === 'R-ioc[0]');
    expect(hit?.metadata.controls.failures).toEqual([{ control: 'C3a', detail: 'd' }]);
    expect(miss?.metadata.controls.failures).toEqual([]);
  });
});

describe('toRunRecord conversation ids', () => {
  it("records the hunt's Investigation conversation as the run's agent conversation", () => {
    const record = toRunRecord(spec('R-ioc[0]'), 'E0', 'id', cleanRun, 'conv-1');
    expect(record.agentConversationIds).toEqual(['conv-1']);
    expect(record.run).toBe(cleanRun);
  });

  it('records it on an INVALID cell too, so a failed hunt is still costed', () => {
    expect(
      toInvalidRecord(spec('R-ioc[0]'), 'E0', 'id', 'no output', 'conv-1').agentConversationIds
    ).toEqual(['conv-1']);
  });

  it('omits the field when the hunt child carried no conversation id', () => {
    expect(toRunRecord(spec('R-ioc[0]'), 'E0', 'id', cleanRun)).not.toHaveProperty(
      'agentConversationIds'
    );
  });
});

describe('INVALID cells score null on every evaluator', () => {
  const evalAll = async (record: HuntRunRecord, failures: ControlFailure[] = []) => {
    const records = fullRecords();
    records[0] = record;
    const examples = buildExamples({ records, labels, buckets, failures, c3b: true });
    const ex = examples[0];
    return Promise.all(
      evaluators().map((e) =>
        e.evaluate({
          output: ex.output,
          metadata: ex.metadata,
          input: undefined,
          expected: ex.output,
        })
      )
    );
  };

  it('a missing coordinator output (invalid record) is INVALID for all 4 evaluators', async () => {
    const results = await evalAll(
      toInvalidRecord(spec('R-ioc[0]'), 'E0', 'id', 'missing-coordinator-output')
    );
    expect(results).toHaveLength(4);
    for (const r of results) {
      expect(r.score).toBeNull();
      expect(r.label).toBe('INVALID');
    }
  });

  it('a C3a control failure on an otherwise valid record is INVALID for all 4 evaluators', async () => {
    const results = await evalAll(toRunRecord(spec('R-ioc[0]'), 'E0', 'id', cleanRun), [
      { control: 'C3a', detail: 'no executed t2', cells: [cellKey('E0', 'R-ioc[0]')] },
    ]);
    for (const r of results) {
      expect(r.score).toBeNull();
      expect(r.label).toBe('INVALID');
      expect(r.explanation).toContain('C3a');
    }
  });

  it('a per-batch-candidates failure is INVALID for all 4 evaluators', async () => {
    const results = await evalAll(toRunRecord(spec('R-ioc[0]'), 'E0', 'id', cleanRun), [
      { control: 'per-batch-candidates', detail: 'ids 9/10', cells: [cellKey('E0', 'R-ioc[0]')] },
    ]);
    for (const r of results) expect(r.label).toBe('INVALID');
  });

  it('control: the same valid record with no failures is NOT INVALID (M3 clean in E0)', async () => {
    const results = await evalAll(toRunRecord(spec('R-ioc[0]'), 'E0', 'id', cleanRun));
    expect(results.some((r) => r.label === 'INVALID')).toBe(false);
    expect(results[3].score).toBe(1);
  });
});

describe('M3 scope (B7)', () => {
  it('scores null with "n/a: not E0" outside E0, and reads record.run, not the record', async () => {
    const ex = buildExamples({ records: fullRecords(), labels, buckets, failures: [], c3b: true });
    const m3 = createCleanValidityEvaluator();
    // `neutral` would leave a drop unlabelled in the report and inconclusive in the gate.
    expect(m3.direction).toBe('maximize');
    const e0 = ex.find((e) => e.output.phase === 'E0')!;
    const ePlus = ex.find((e) => e.output.phase === 'E+')!;
    const r0 = await m3.evaluate({
      output: e0.output,
      metadata: e0.metadata,
      input: undefined,
      expected: e0.output,
    });
    const rp = await m3.evaluate({
      output: ePlus.output,
      metadata: ePlus.metadata,
      input: undefined,
      expected: ePlus.output,
    });
    expect(r0.score).toBe(1);
    expect(rp).toMatchObject({ score: null, label: 'n/a: not E0' });
  });
});

describe('controls', () => {
  it('C3a fires when E+ R-beh-A reports have no executed behaviour, and is silent when one executed', () => {
    const mk = (executed: boolean) =>
      toRunRecord(spec('R-beh[x]', 'R-beh-A'), 'E+', 'id', {
        ...cleanRun,
        tier1_status: 'environment_hits_found',
        behaviours: [
          {
            executed,
            hit: executed,
            technique_id: 'T1',
            hits: [{ _id: 'a#0#positive', _index: 'i' }],
          },
        ],
      });
    expect(c3aFailure([mk(false)])?.control).toBe('C3a');
    expect(c3aFailure([mk(true)])).toBeNull();
    expect(c3aFailure([])).toBeNull();
  });

  it('C3a ignores INVALID records', () => {
    expect(
      c3aFailure([toInvalidRecord(spec('R-beh[x]', 'R-beh-A'), 'E+', 'id', 'boom')])
    ).toBeNull();
  });

  it('C3b needs an executed hit with a technique id and hit refs', () => {
    const run = (b: CoordinatorRun['behaviours'][number]) =>
      toRunRecord(spec('R-beh[x]', 'R-beh-A'), 'E+', 'id', { ...cleanRun, behaviours: [b] });
    expect(
      c3bHolds([
        run({ executed: true, hit: true, technique_id: 'T1', hits: [{ _id: 'a', _index: 'i' }] }),
      ])
    ).toBe(true);
    expect(c3bHolds([run({ executed: true, hit: true, technique_id: 'T1', hits: [] })])).toBe(
      false
    );
    expect(c3bHolds([run({ executed: true, hit: true, hits: [{ _id: 'a', _index: 'i' }] })])).toBe(
      false
    );
  });

  it('C2 leak audit fails an R-beh report that carries an E+ host token, and passes a clean one', () => {
    const positives = [{ host: { name: 'victim-host-01' } }];
    const reports = [
      {
        runKey: 'R-beh[leaky]',
        reportClass: 'R-beh-A' as const,
        document: { text: 'seen on victim-host-01' },
      },
      {
        runKey: 'R-beh[clean]',
        reportClass: 'R-beh-A' as const,
        document: { text: 'generic text' },
      },
      {
        runKey: 'R-ioc[leaky]',
        reportClass: 'R-ioc' as const,
        document: { text: 'victim-host-01' },
      },
    ];
    const failures = leakAuditFailures(reports, positives, PHASES);
    expect(failures.map((f) => f.control)).toEqual(['C2']);
    expect(failures[0].detail).toContain('R-beh[leaky]');
    expect(failures[0].cells).toHaveLength(3);
  });

  it('C2 leak audit lets an R-confirm report name its own indicator and nothing else', () => {
    const positives = [
      { host: { name: 'victim-host-01' }, destination: { domain: 'own.example' } },
    ];
    const report = (runKey: string, text: string) => ({
      runKey,
      reportClass: 'R-confirm' as const,
      document: { text, 'extracted.iocs': [{ type: 'domain', value: 'own.example' }] },
    });
    const failures = leakAuditFailures(
      [
        report('R-confirm[own]', 'beacon to own.example'),
        report('R-confirm[leaky]', 'seen on victim-host-01'),
      ],
      positives,
      PHASES
    );
    expect(failures).toHaveLength(1);
    expect(failures[0].detail).toContain('R-confirm[leaky]');
  });
});

describe('foreignHitIds', () => {
  it('flags hits from an index that backs no seeded stream, in any tier', () => {
    const run: CoordinatorRun = {
      ...cleanRun,
      tier1_hits: [
        { _id: 'good', _index: SEEDED_INDEX },
        { _id: 'alien', _index: '.ds-logs-someone-elses-default-1' },
      ],
      behaviours: [
        {
          executed: true,
          hit: true,
          hits: [{ _id: 'alien2', _index: 'metrics-elsewhere-default' }],
        },
      ],
    };
    expect(foreignHitIds(run, 'E+', labels)).toEqual(['alien', 'alien2']);
  });

  it('flags a document this suite did not seed even when it sits in a seeded stream', () => {
    const run: CoordinatorRun = {
      ...cleanRun,
      tier1_hits: [
        { _id: 'ours', _index: SEEDED_INDEX },
        { _id: 'somebody-elses', _index: SEEDED_INDEX },
      ],
    };
    expect(foreignHitIds(run, 'E+', labels, new Set(['ours']))).toEqual(['somebody-elses']);
  });
});

describe('missingOutputReason', () => {
  it('names the sweep status when the sweep did not complete', () => {
    for (const status of ['skipped', 'failed', 'cancelled', 'timed_out']) {
      expect(missingOutputReason('rep-1', status)).toMatch(
        new RegExp(`^sweep-not-completed: sweep ended ${status}`)
      );
    }
  });

  it('keeps the parse-problem reason for a completed (or unknown) sweep', () => {
    expect(missingOutputReason('rep-1', 'completed')).toMatch(/^missing-coordinator-output/);
    expect(missingOutputReason('rep-1', undefined)).toMatch(/^missing-coordinator-output/);
  });
});

describe('assertEveryHuntMeasured', () => {
  const example = (phase: 'E0' | 'E+', runKey: string, invalid?: string, failures = []) => ({
    output: {
      phase,
      runKey,
      invalid,
      reportClass: 'R-beh-A' as const,
      run: {} as CoordinatorRun,
    },
    metadata: { controls: { failures } },
  });

  it('passes when every planned hunt has a valid result', () => {
    expect(() => assertEveryHuntMeasured([example('E0', 'R-ioc[a]')])).not.toThrow();
  });

  it('names the phase, report and reason of every hunt without a valid result', () => {
    expect(() =>
      assertEveryHuntMeasured([
        example('E+', 'R-ioc[a]'),
        example('E0', 'R-ioc[a]', 'missing-coordinator-output: x'),
        example('E0', 'R-beh[a]', undefined, [{ control: 'C1', detail: 'dirty' }] as never),
      ])
    ).toThrow(/2 of 3 hunts.*E0 R-ioc\[a\]: missing-coordinator-output.*E0 R-beh\[a\]: C1: dirty/s);
  });

  const tier2 = (runKey: string, reason: string, reportClass = 'R-beh-A' as const) => ({
    ...example('E+', runKey),
    output: {
      ...example('E+', runKey).output,
      reportClass,
      run: { tier2_skipped_reason: reason, behaviours: [] } as unknown as CoordinatorRun,
    },
  });

  it('fails on a hunt whose tier 2 was aborted by infrastructure, naming it', () => {
    expect(() =>
      assertEveryHuntMeasured([example('E+', 'R-ioc[a]'), tier2('R-beh[a]', 'no_connector')])
    ).toThrow(/1 of 2 hunts.*E\+ R-beh\[a\]: tier 2 aborted.*no_connector/s);
  });

  it.each(['no_tier2_targets'])('counts %s as a measured result', (reason) => {
    expect(() => assertEveryHuntMeasured([tier2('R-beh[a]', reason)])).not.toThrow();
  });

  it('fails when nothing was measured', () => {
    expect(() => assertEveryHuntMeasured([])).toThrow(/nothing was measured/);
  });
});

describe('a hunt that stopped before it searched anything', () => {
  const allEvaluators = [
    createCleanValidityEvaluator(),
    createSeededHitRecallTier1Evaluator(),
    createSeededHitRecallTier2Evaluator(),
    createUntiedMatchRecallEvaluator(),
    createUntiedMatchOnCleanDataEvaluator(),
    createFalseHitRateEvaluator(),
  ];

  const hunt = (
    reportClass: 'R-ioc' | 'R-decoy(a)' | 'R-beh-A' | 'R-beh-B',
    phase: Phase,
    run: Partial<CoordinatorRun>
  ) => {
    const output: HuntRunRecord = {
      runKey: `${reportClass}[x]`,
      phase,
      reportClass,
      run: {
        tier1_status: 'no_environment_hits',
        behaviours: [],
        completeness: 'complete',
        ...run,
      } as CoordinatorRun,
      tier1HitIds: [],
      tier2HitIds: [],
    };
    const metadata = {
      labels: buildLabels({ manifest: loadManifest(), samples: loadSamples() }),
      report_class: reportClass,
      phase,
      noise: [],
      twinChanged: [],
      twinRetained: [],
      foreign: [],
      fixture: [],
      controls: { failures: [] },
    };
    return { output, metadata };
  };

  const scores = ({ output, metadata }: ReturnType<typeof hunt>) =>
    Promise.all(
      allEvaluators.map(async (e) => {
        const result = await e.evaluate({
          output,
          metadata,
          input: undefined,
          expected: output,
        });
        return { name: e.name, score: result.score, label: result.label };
      })
    );

  const stopped = [
    ...(['E+', 'E0', 'E-'] as const).flatMap((phase) => [
      ['R-ioc', phase, 'scope_blocked'] as const,
      ['R-ioc', phase, 'no_searchable_input'] as const,
      ['R-decoy(a)', phase, 'scope_blocked'] as const,
      ['R-ioc', phase, 'report_not_found'] as const,
      ['R-ioc', phase, 'extraction_pending'] as const,
      ['R-beh-A', phase, 'report_not_found'] as const,
      ['R-beh-A', phase, 'extraction_pending'] as const,
    ]),
  ];

  it.each(stopped)('%s %s with %s is unmeasured', async (reportClass, phase, reason) => {
    const example = hunt(reportClass, phase, {
      tier1_status: 'no_searchable_terms',
      tier2_skipped_reason: reason,
      completeness: 'incomplete_retryable',
    });

    expect(() => assertEveryHuntMeasured([example])).toThrow(
      new RegExp(`${phase.replace('+', '\\+')} .*\\[x\\]: .*${reason}`)
    );
    for (const result of await scores(example)) {
      expect(result).toEqual({ name: result.name, score: null, label: 'INVALID' });
    }
  });

  describe('when the ATT&CK catalog was unavailable', () => {
    const { plantedBehaviours } = buildLabels({ manifest: loadManifest(), samples: loadSamples() });
    const scorable = plantedBehaviours.filter((p) => p.techniques.length > 0);
    const found = scorable[0];
    const chain = scorable.filter((p) => p.chain === found.chain);
    const related = (a: string, b: string) => a.split('.')[0] === b.split('.')[0];
    const lost = chain.find((p) => !p.techniques.some((t) => related(t, found.techniques[0])))!
      .techniques[0];

    const behaviour = (hit: boolean) => ({
      technique_id: found.techniques[0],
      execution: { executed: true, hit },
      hits: hit ? [{ id: found.positiveDocIds[0], index: 'logs' }] : [],
    });

    const wireHunt = (
      reportClass: 'R-ioc' | 'R-decoy(a)' | 'R-beh-A',
      phase: Phase,
      behaviors: object[],
      incomplete: object[]
    ) => {
      const run = wireToCoordinatorRun({
        tier1: { status: 'no_environment_hits', hits: [] },
        tier2: { behaviors, ...(incomplete.length > 0 && { incomplete }) },
        completeness: incomplete.length > 0 ? 'incomplete_retryable' : 'complete',
      } as unknown as Parameters<typeof wireToCoordinatorRun>[0]);
      const example = hunt(reportClass, phase, run);
      return {
        ...example,
        output: { ...example.output, chain: found.chain, reportIocValues: ['x'] },
      };
    };

    const unavailable = { reason: 'catalog_unavailable', technique_id: lost };

    it.each(['E+', 'E0', 'E-'] as const)(
      'R-beh-A %s with no behaviour searched is unmeasured and named',
      async (phase) => {
        const example = wireHunt('R-beh-A', phase, [], [{ reason: 'catalog_unavailable' }]);

        expect(() => assertEveryHuntMeasured([example])).toThrow(
          /R-beh-A\[x\]: .*catalog_unavailable/
        );
        for (const { name, score } of await scores(example)) {
          expect({ name, score }).toEqual({ name, score: null });
        }
      }
    );

    it.each(['E+', 'E0'] as const)(
      'R-beh-A %s with an executed miss and a lost technique is unmeasured',
      async (phase) => {
        const example = wireHunt('R-beh-A', phase, [behaviour(false)], [unavailable]);

        expect(() => assertEveryHuntMeasured([example])).toThrow(/catalog_unavailable/);
        for (const { name, score } of await scores(example)) {
          expect({ name, score }).toEqual({ name, score: null });
        }
      }
    );

    it('keeps a confirmed hit and leaves the lost behaviour out of recall', async () => {
      const example = wireHunt('R-beh-A', 'E+', [behaviour(true)], [unavailable]);
      const without = wireHunt('R-beh-A', 'E+', [behaviour(true)], []);
      const recall = async (e: ReturnType<typeof wireHunt>) =>
        (await scores(e)).find(({ name }) => name === 'HuntWatchSeededHitRecallTier2')?.score;

      expect(() => assertEveryHuntMeasured([example])).not.toThrow();
      expect(await recall(example)).toBeGreaterThan((await recall(without)) as number);
    });

    it('scores an ordinary miss as 0 when the catalog worked', async () => {
      const example = wireHunt('R-beh-A', 'E+', [behaviour(false)], []);
      const results = await scores(example);

      expect(() => assertEveryHuntMeasured([example])).not.toThrow();
      expect(results.find(({ name }) => name === 'HuntWatchSeededHitRecallTier2')?.score).toBe(0);
    });

    it.each(['R-ioc', 'R-decoy(a)'] as const)('keeps a %s hunt measured', async (cls) => {
      const example = wireHunt(cls, 'E0', [], [{ reason: 'catalog_unavailable' }]);

      expect(() => assertEveryHuntMeasured([example])).not.toThrow();
      const results = await scores(example);
      expect(results.filter(({ label }) => label === 'INVALID')).toEqual([]);
      expect(results.find(({ name }) => name === 'HuntWatchCleanValidity')?.score).toBeNull();
    });
  });

  it.each(['R-ioc', 'R-decoy(a)'] as const)('a no-hit %s hunt stays measured', async (cls) => {
    const example = hunt(cls, 'E0', {});

    expect(() => assertEveryHuntMeasured([example])).not.toThrow();
    const results = await scores(example);
    expect(results.filter(({ label }) => label === 'INVALID')).toEqual([]);
    expect(results.find(({ name }) => name === 'HuntWatchCleanValidity')?.score).toBe(1);
  });

  it.each(['E+', 'E0', 'E-'] as const)(
    'R-beh-A %s with tier2_failed is unmeasured',
    async (phase) => {
      const example = hunt('R-beh-A', phase, {
        tier2_skipped_reason: 'tier2_failed',
        completeness: 'incomplete_retryable',
      });

      expect(() => assertEveryHuntMeasured([example])).toThrow(
        new RegExp(`${phase.replace('+', '\\+')} R-beh-A\\[x\\]: .*tier2_failed`)
      );
      for (const result of await scores(example)) {
        expect({ name: result.name, score: result.score }).toEqual({
          name: result.name,
          score: null,
        });
      }
    }
  );

  // The coordinator's result when it could not run a requested tier 2.
  const tier2Lost = {
    tier2_skipped_reason: 'tier2_failed',
    completeness: 'incomplete_retryable' as const,
    coordinator_incomplete: ['generation_failed' as const],
  };
  const cleanScore = async (example: ReturnType<typeof hunt>) =>
    (await scores(example)).find(({ name }) => name === 'HuntWatchCleanValidity')?.score;

  it.each(['R-ioc', 'R-decoy(a)'] as const)(
    'keeps a %s hunt with tier2_failed measured, with no clean validity',
    async (cls) => {
      const example = hunt(cls, 'E0', tier2Lost);

      expect(() => assertEveryHuntMeasured([example])).not.toThrow();
      expect((await scores(example)).filter(({ label }) => label === 'INVALID')).toEqual([]);
      expect(await cleanScore(example)).toBeNull();
    }
  );

  it.each([
    ['a tier 1 hit', { tier1_status: 'environment_hits_found' }],
    ['a gap beyond tier 2', { coordinator_incomplete: ['generation_failed', 'input_truncated'] }],
    ['a tier 1 search that never ran', { tier1_status: 'no_searchable_terms' }],
  ] as const)('scores 0 for %s although tier 2 was lost', async (_, run) => {
    expect(
      await cleanScore(
        hunt('R-ioc', 'E0', { ...tier2Lost, ...(run as unknown as Partial<CoordinatorRun>) })
      )
    ).toBe(0);
  });

  it('scores 0 for an incomplete result that did not lose tier 2', async () => {
    expect(await cleanScore(hunt('R-ioc', 'E0', { completeness: 'incomplete_retryable' }))).toBe(0);
  });

  it('carries the coordinator gaps through the wire adapter', () => {
    const run = wireToCoordinatorRun({
      tier1: { status: 'no_environment_hits', hits: [] },
      incomplete: [{ reason: 'input_truncated', detail: 'x' }],
      completeness: 'incomplete_final',
    } as unknown as Parameters<typeof wireToCoordinatorRun>[0]);

    expect(run.coordinator_incomplete).toEqual(['input_truncated']);
  });

  describe('when part of tier 2 did not run', () => {
    // `completeness` as the product derives it from the gap's reason.
    const partial = (
      reasons: string[],
      completeness: 'incomplete_retryable' | 'incomplete_final' = 'incomplete_retryable'
    ) =>
      ({
        tier2_incomplete: reasons.map((reason) => ({ reason, technique_id: 'T1059' })),
        completeness,
      }) as unknown as Partial<CoordinatorRun>;

    it.each(
      (['R-ioc', 'R-decoy(a)'] as const).flatMap((cls) =>
        (
          [
            ['generation_failed', 'incomplete_retryable'],
            ['execute_failed', 'incomplete_retryable'],
            ['generation_budget', 'incomplete_retryable'],
            ['query_out_of_scope', 'incomplete_retryable'],
            ['query_ungrounded', 'incomplete_retryable'],
            ['quote_ungrounded', 'incomplete_retryable'],
            ['catalog_unavailable', 'incomplete_retryable'],
            ['unknown_technique_id', 'incomplete_final'],
            ['collapsed', 'incomplete_final'],
          ] as const
        ).map(([reason, completeness]) => [cls, reason, completeness] as const)
      )
    )('gives a %s hunt with %s no clean validity', async (cls, reason, completeness) => {
      const example = hunt(cls, 'E0', partial([reason], completeness));

      expect(() => assertEveryHuntMeasured([example])).not.toThrow();
      expect(await cleanScore(example)).toBeNull();
    });

    it.each([
      ['unlinked_to_report', 'incomplete_final'],
      ['rows_unclassifiable', 'incomplete_final'],
      ['refs_unavailable', 'incomplete_final'],
      ['catalog_disabled', 'incomplete_final'],
    ] as const)('still scores 0 for %s', async (reason, completeness) => {
      expect(await cleanScore(hunt('R-ioc', 'E0', partial([reason], completeness)))).toBe(0);
    });

    it.each(['generation_budget', 'catalog_unavailable', 'execute_failed'])(
      'still scores 0 for an unlinked match beside %s',
      async (reason) => {
        const example = hunt('R-ioc', 'E0', partial([reason, 'unlinked_to_report']));

        expect(await cleanScore(example)).toBe(0);
      }
    );

    it.each(
      (['R-ioc', 'R-decoy(a)'] as const).flatMap((cls) =>
        (['unknown_technique_id', 'collapsed'] as const).map((reason) => [cls, reason] as const)
      )
    )('still scores 0 for a %s real loss beside %s', async (cls, reason) => {
      const unlinked = hunt(cls, 'E0', partial([reason, 'unlinked_to_report'], 'incomplete_final'));
      const tier1Hit = hunt(cls, 'E0', {
        ...partial([reason], 'incomplete_final'),
        tier1_status: 'environment_hits_found',
      });

      expect(await cleanScore(unlinked)).toBe(0);
      expect(await cleanScore(tier1Hit)).toBe(0);
    });

    it('names the lost reasons where clean validity is not scored', async () => {
      const example = hunt('R-ioc', 'E0', partial(['generation_budget', 'collapsed']));

      const result = await createCleanValidityEvaluator().evaluate({
        ...example,
        input: undefined,
        expected: example.output,
      });

      expect(result.explanation).toContain('generation_budget, collapsed');
    });

    it.each([
      ['a tier 1 hit', { tier1_status: 'environment_hits_found' }],
      [
        'a tier 2 hit',
        { behaviours: [{ technique_id: 'T1059', executed: true, hit: true, hits: [] }] },
      ],
      ['a gap outside the tiers', { coordinator_incomplete: ['input_truncated'] }],
    ])('still scores 0 for %s', async (_, run) => {
      const example = hunt('R-ioc', 'E0', {
        ...partial(['generation_budget']),
        ...(run as unknown as Partial<CoordinatorRun>),
      });

      expect(await cleanScore(example)).toBe(0);
    });
  });

  describe('when tier 1 did not search everything', () => {
    const gap = (reason: 'search_partial' | 'index_unavailable') => ({
      tier1_incomplete: [reason],
      completeness: 'incomplete_retryable' as const,
    });

    it.each(
      (['search_partial', 'index_unavailable'] as const).flatMap((reason) =>
        (['E+', 'E0', 'E-'] as const).map((phase) => [phase, reason] as const)
      )
    )('an R-ioc %s hunt with %s and no hit is unmeasured and named', async (phase, reason) => {
      const example = hunt('R-ioc', phase, gap(reason));

      expect(() => assertEveryHuntMeasured([example])).toThrow(
        new RegExp(`R-ioc\\[x\\]: .*${reason}`)
      );
      for (const { name, score } of await scores(example)) {
        expect({ name, score }).toEqual({ name, score: null });
      }
    });

    it('keeps a hunt with a gap and a tier 1 hit scored', async () => {
      const example = hunt('R-ioc', 'E0', {
        ...gap('search_partial'),
        tier1_status: 'environment_hits_found',
      });

      expect(() => assertEveryHuntMeasured([example])).not.toThrow();
      expect(await cleanScore(example)).toBe(0);
    });

    it('scores a miss without a gap', async () => {
      const example = hunt('R-ioc', 'E+', {});
      const { plantedIocs } = example.metadata.labels;
      example.output.reportIocValues = [plantedIocs[0].value];

      expect(() => assertEveryHuntMeasured([example])).not.toThrow();
      expect(
        (await scores(example)).find(({ name }) => name === 'HuntWatchSeededHitRecallTier1')?.score
      ).toBe(0);
    });

    const withFalseHit = (
      cls: 'R-ioc' | 'R-decoy(a)' | 'R-beh-B',
      phase: Phase,
      reason: 'search_partial' | 'index_unavailable'
    ) => {
      const example = hunt(cls, phase, {
        ...gap(reason),
        behaviours: [
          { technique_id: 'T1059', executed: true, hit: true, hits: [{ _id: 'noise1' }] },
        ],
      } as unknown as Partial<CoordinatorRun>);
      example.output.tier2HitIds = ['noise1'];
      (example.metadata.noise as string[]).push('noise1');
      return example;
    };
    const byName = async (example: ReturnType<typeof hunt>) =>
      Object.fromEntries((await scores(example)).map(({ name, score }) => [name, score]));

    it.each(
      (['R-ioc', 'R-decoy(a)', 'R-beh-B'] as const).flatMap((cls) =>
        (['search_partial', 'index_unavailable'] as const).map((reason) => [cls, reason] as const)
      )
    )('scores a tier 2 false hit on %s E0 with %s and still fails the run', async (cls, reason) => {
      const example = withFalseHit(cls, 'E0', reason);

      expect(await byName(example)).toEqual({
        HuntWatchCleanValidity: 0,
        HuntWatchFalseHitRate: 1,
        HuntWatchSeededHitRecallTier1: null,
        HuntWatchSeededHitRecallTier2: null,
        HuntWatchUntiedBehaviourMatchRecall: null,
        HuntWatchUntiedBehaviourMatchOnCleanData: null,
      });
      expect(() => assertEveryHuntMeasured([example])).toThrow(
        new RegExp(`E0 .*\\[x\\]: .*${reason}.*hit \\(noise1\\)`)
      );
    });

    it('scores what an R-beh-B hunt found and none of its misses', async () => {
      const example = withFalseHit('R-beh-B', 'E+', 'search_partial');
      const { plantedIocs, plantedBehaviours } = example.metadata.labels;
      example.output.reportIocValues = [plantedIocs[0].value];
      example.output.chain = plantedBehaviours.find((p) => p.techniques.length > 0)!.chain;

      expect(await byName(example)).toEqual({
        HuntWatchCleanValidity: null,
        HuntWatchFalseHitRate: 1,
        HuntWatchSeededHitRecallTier1: null,
        HuntWatchSeededHitRecallTier2: null,
        HuntWatchUntiedBehaviourMatchRecall: null,
        HuntWatchUntiedBehaviourMatchOnCleanData: null,
      });
      expect(() => assertEveryHuntMeasured([example])).toThrow(/search_partial.*hit \(noise1\)/);
    });

    it('keeps a recall that rests on a tier 2 hit', async () => {
      const example = hunt('R-beh-B', 'E+', gap('search_partial'));
      const planted = example.metadata.labels.plantedBehaviours.find(
        (p) => p.techniques.length > 0
      )!;
      const id = planted.positiveDocIds[0];
      example.output.chain = planted.chain;
      example.output.reportIocValues = [example.metadata.labels.plantedIocs[0].value];
      example.output.run.behaviours = [
        { technique_id: planted.techniques[0], executed: true, hit: true, hits: [{ _id: id }] },
      ] as unknown as CoordinatorRun['behaviours'];

      const results = await byName(example);

      expect(results.HuntWatchSeededHitRecallTier2).toBeGreaterThan(0);
      expect(results.HuntWatchSeededHitRecallTier1).toBeNull();
    });

    it('leaves a class that does not need tier 1 measured', () => {
      expect(() =>
        assertEveryHuntMeasured([hunt('R-beh-A', 'E0', gap('search_partial'))])
      ).not.toThrow();
    });
  });

  it('scores no clean validity for a behaviour hunt that lost tier 2', async () => {
    const example = hunt('R-beh-A', 'E0', { tier2_skipped_reason: 'no_connector' });

    const results = await scores(example);
    expect(results.find(({ name }) => name === 'HuntWatchCleanValidity')).toEqual({
      name: 'HuntWatchCleanValidity',
      score: null,
      label: 'INVALID',
    });
  });
});
