/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvaluationResult, Evaluator } from '@kbn/evals';
import {
  createFalseHitRateEvaluator,
  createSeededHitRecallTier1Evaluator,
  createSeededHitRecallTier2Evaluator,
  createUntiedMatchOnCleanDataEvaluator,
  createUntiedMatchRecallEvaluator,
  type HuntRunRecord,
} from './recall_false_hits';
import type { HuntExample, HuntMetadata } from './run_record';
import { loadManifest, loadSamples } from '../fixtures/load_corpus';
import { buildLabels } from '../datasets/labels';
import { buildPhasePlan } from '../harness/seeder';
import type { CoordinatorRun } from '../types';

const manifest = loadManifest();
const samples = loadSamples();
const labels = buildLabels({ manifest, samples });

const CHAIN = labels.chainOf['00140285'];

const baseRun: CoordinatorRun = {
  tier1_status: 'environment_hits_found',
  behaviours: [
    {
      executed: true,
      hit: true,
      technique_id: 'T1003.001',
      hits: [{ _id: '00140285#0#positive', _index: '.ds-logs-endpoint.events.process-default' }],
      row_count: 1,
    },
  ],
  completeness: 'complete',
  tier2_when: 'always',
};

const record = (overrides: Partial<CoordinatorRun> = {}): HuntRunRecord => ({
  runKey: 'R-beh[bits-mshta]',
  phase: 'E+',
  reportClass: 'R-beh-A',
  sampleBase: '00140285',
  chain: CHAIN,
  run: { ...baseRun, ...overrides },
  tier1HitIds: [],
  tier2HitIds: (overrides.behaviours ?? baseRun.behaviours).flatMap((b) =>
    (b.hits ?? []).map((h) => h._id)
  ),
  tier1MatchedIocs: [],
});

const metadata = {
  labels,
  noise: buildPhasePlan('E0', samples, Date.now()).buckets.noise,
  twinChanged: [],
  twinRetained: [],
  foreign: [],
  fixture: ['logs-ti_abusech.url#0#fixture'],
};

const eval_ = async (
  e: Evaluator<HuntExample, HuntRunRecord>,
  rec: HuntRunRecord
): Promise<EvaluationResult> =>
  // The evaluators under test read only labels and the id buckets, so the
  // per-cell fields (report_class, phase, controls) are left out.
  e.evaluate({
    output: rec,
    metadata: metadata as unknown as HuntMetadata,
    input: undefined,
    expected: rec,
  });

/** All chain-scoped, scorable planted behaviours (the T2 denominator). */
const scorableInChain = () =>
  labels.plantedBehaviours.filter((p) => p.chain === CHAIN && p.techniques.length > 0);

describe('corpus anchor', () => {
  it('sample 00140285 belongs to a chain', () => {
    expect(CHAIN).toEqual(expect.any(String));
  });
});

describe('M1/M2 CODE evaluator wiring (spec-level mutation proof)', () => {
  it('Tier 2 recall scores a planted, technique-matched, id-matched hit as found', async () => {
    const score = await eval_(createSeededHitRecallTier2Evaluator(), record());
    expect(score.score).not.toBeNull();
    expect(score.score as number).toBeGreaterThan(0);
  });

  it('MUTANT: behaviour hit ids swapped to noise must score 0 (design v1 §4 mutation proof)', async () => {
    const swapped = record({
      behaviours: [
        {
          executed: true,
          hit: true,
          technique_id: 'T1003.001',
          hits: [{ _id: metadata.noise[0], _index: '.ds-logs-endpoint.events.process-default' }],
          row_count: 1,
        },
      ],
    });
    swapped.tier2HitIds = [metadata.noise[0]];
    const base = await eval_(createSeededHitRecallTier2Evaluator(), record());
    const mutant = await eval_(createSeededHitRecallTier2Evaluator(), swapped);
    expect(base.score).not.toBeNull();
    expect(mutant.score).toBe(0);
    expect(base.score).not.toEqual(mutant.score);
  });

  it('Tier 1 recall reflects matched planted IoCs only, scoped to the report values', async () => {
    const planted = labels.plantedIocs[0];
    expect(planted).toBeDefined();
    const chainOfPlanted = labels.chainOf[planted.docIds[0].split('#')[0]];
    const withIoc = record();
    withIoc.reportClass = 'R-ioc';
    withIoc.chain = chainOfPlanted;
    const requested = labels.plantedIocs
      .filter((p) => labels.chainOf[p.docIds[0].split('#')[0]] === chainOfPlanted)
      .map((p) => p.value);
    withIoc.reportIocValues = requested;
    withIoc.tier1MatchedIocs = [{ value: planted.value, hitIds: [planted.docIds[0]] }];
    const score = await eval_(createSeededHitRecallTier1Evaluator(), withIoc);
    expect(score.score).toBe(1 / requested.length);
    // An unplanted match must not inflate the label's numerator past the score.
    const withStray = { ...withIoc };
    withStray.tier1MatchedIocs = [
      ...withIoc.tier1MatchedIocs,
      { value: 'unplanted.example.org', hitIds: ['x#0#positive'] },
    ];
    const strayScore = await eval_(createSeededHitRecallTier1Evaluator(), withStray);
    expect(strayScore.score).toBe(1 / requested.length);
    expect(strayScore.label).toContain(`(1/${requested.length})`);
    const noMatch = record();
    noMatch.reportClass = 'R-ioc';
    noMatch.chain = chainOfPlanted;
    noMatch.reportIocValues = withIoc.reportIocValues;
    const zero = await eval_(createSeededHitRecallTier1Evaluator(), noMatch);
    expect(zero.score).toBe(0);
  });

  it('M1 applicability: non-E+ phases and non-requesting reports score null, not 0', async () => {
    const t1 = createSeededHitRecallTier1Evaluator();
    const t2 = createSeededHitRecallTier2Evaluator();
    // E0: positives are not seeded; a clean run must not dilute recall. The
    // R-ioc record makes this non-vacuous: without the phase guard it would
    // score 0 against its own requested IoCs.
    const planted = labels.plantedIocs[0];
    const chainOfPlanted = labels.chainOf[planted.docIds[0].split('#')[0]];
    const rIocE0 = record();
    rIocE0.phase = 'E0';
    rIocE0.reportClass = 'R-ioc';
    rIocE0.chain = chainOfPlanted;
    rIocE0.reportIocValues = labels.plantedIocs
      .filter((p) => labels.chainOf[p.docIds[0].split('#')[0]] === chainOfPlanted)
      .map((p) => p.value);
    rIocE0.tier1MatchedIocs = [];
    expect((await eval_(t1, rIocE0)).score).toBeNull();
    const e0 = record();
    e0.phase = 'E0';
    expect((await eval_(t2, e0)).score).toBeNull();
    // R-beh carries no IoCs: tier 1 is not applicable.
    expect((await eval_(t1, record())).score).toBeNull();
    // R-ioc carries no behavioural text: tier 2 is not applicable.
    const rIoc = record();
    rIoc.reportClass = 'R-ioc';
    expect((await eval_(t2, rIoc)).score).toBeNull();
  });

  it("M1-T2 scoping: other chains' positives never enter this report's denominator", async () => {
    const rec = record();
    // The report recalls its own chain's first behaviour's doc...
    const ownPlanted = labels.plantedBehaviours.find(
      (p) => p.chain === CHAIN && p.techniques.length > 0
    );
    expect(ownPlanted).toBeDefined();
    const score = await eval_(createSeededHitRecallTier2Evaluator(), rec);
    // Denominator is the chain's scorable steps, not the whole corpus.
    expect(score.score).toBe(1 / scorableInChain().length);
    // Whole-corpus denominator would be strictly larger (regression guard).
    expect(labels.plantedBehaviours.length).toBeGreaterThan(scorableInChain().length);
  });

  it('M1-T2: an infra skip before any behaviour executed is INVALID, not recall 0', async () => {
    for (const reason of [
      'no_report_text',
      'no_inference',
      'no_connector',
      'no_inference_plugin',
      'scope_blocked',
      'no_searchable_input',
    ]) {
      const rec = record({ behaviours: [], tier2_skipped_reason: reason });
      rec.tier2HitIds = [];
      const verdict = await eval_(createSeededHitRecallTier2Evaluator(), rec);
      expect(verdict.score).toBeNull();
    }
    // The same flags with behaviours that DID execute still score on them:
    // the guard only fires when nothing executed.
    const partial = record({
      behaviours: [],
      tier2_skipped_reason: 'no_connector',
    });
    partial.run = {
      ...partial.run,
      behaviours: [
        {
          executed: true,
          hit: true,
          technique_id: 'T1003.001',
          hits: [
            { _id: '00140285#0#positive', _index: '.ds-logs-endpoint.events.process-default' },
          ],
        },
      ],
    };
    partial.tier2HitIds = ['00140285#0#positive'];
    const partialScore = await eval_(createSeededHitRecallTier2Evaluator(), partial);
    expect(partialScore.score).not.toBeNull();

    // tier2_failed covers connection and model-output errors alike: unmeasured.
    const failed = record({ behaviours: [], tier2_skipped_reason: 'tier2_failed' });
    failed.tier2HitIds = [];
    failed.reportIocValues = ['evil.example'];
    expect((await eval_(createSeededHitRecallTier2Evaluator(), failed)).score).toBeNull();
    // no_tier2_targets (the model resolved a dataset with no behavioural rows)
    // stays scoreable as an honest recall 0.
    const noTargets = record({ behaviours: [], tier2_skipped_reason: 'no_tier2_targets' });
    noTargets.tier2HitIds = [];
    noTargets.reportIocValues = ['evil.example'];
    expect((await eval_(createSeededHitRecallTier2Evaluator(), noTargets)).score).toBe(0);
  });

  it('scores a hit on a benign background event as false, never as recall', async () => {
    const rec = record({
      behaviours: [
        {
          executed: true,
          hit: true,
          technique_id: 'T1003.001',
          hits: [{ _id: metadata.noise[0], _index: '.ds-logs-endpoint.events.process-default' }],
          row_count: 1,
        },
      ],
    });
    expect((await eval_(createFalseHitRateEvaluator(), rec)).score).toBe(1);
    expect((await eval_(createSeededHitRecallTier2Evaluator(), rec)).score).toBe(0);
  });

  it('M2: a Tier 1 IoC hit on a planted positive with no Tier 2 behaviours is true, not false', async () => {
    // Regression: the old code classified every hit against
    // behaviours[0].technique_id, so a lone Tier 1 hit got technique '' and
    // scored as an off-technique false hit.
    const rec = record({ behaviours: [] });
    rec.tier1HitIds = ['00140285#0#positive'];
    rec.tier1MatchedIocs = [];
    const score = await eval_(createFalseHitRateEvaluator(), rec);
    expect(score.score).toBe(0);
  });

  it('M2: a later behaviour is judged against its own technique, not the first one', async () => {
    // Find two samples with distinct techniques in the same chain.
    const chainSteps = labels.plantedBehaviours.filter(
      (p) => p.chain === CHAIN && p.techniques.length > 0
    );
    const first = chainSteps[0];
    // Distinct means neither step carries the other's lead technique, so the
    // first behaviour's technique would make these hits off-technique.
    const other = chainSteps.find(
      (p) =>
        !p.techniques.includes(first.techniques[0]) && !first.techniques.includes(p.techniques[0])
    );
    expect(other).toBeDefined();
    if (!other) throw new Error(`chain ${CHAIN} has no two steps with distinct techniques`);
    // First behaviour misses; the later behaviour hits its own technique's doc.
    const rec = record({
      behaviours: [
        { executed: true, hit: false, technique_id: first.techniques[0], hits: [] },
        {
          executed: true,
          hit: true,
          technique_id: other.techniques[0],
          hits: other.positiveDocIds.map((id) => ({
            _id: id,
            _index: '.ds-logs-endpoint.events.process-default',
          })),
        },
      ],
    });
    rec.tier2HitIds = rec.run.behaviours!.flatMap((b) => (b.hits ?? []).map((h) => h._id));
    const score = await eval_(createFalseHitRateEvaluator(), rec);
    // Under the old first-behaviour technique these hits were off-technique
    // false hits; under their own technique they are true.
    expect(score.score).toBe(0);
  });

  it('M2: duplicate hits across tiers count once (all-false scores 1, not 0.5)', async () => {
    const rec = record({ behaviours: [] });
    rec.tier1HitIds = [metadata.noise[0]];
    rec.run = {
      ...rec.run,
      behaviours: [
        {
          executed: true,
          hit: true,
          technique_id: 'T1003.001',
          hits: [{ _id: metadata.noise[0], _index: '.ds-logs-endpoint.events.process-default' }],
          row_count: 1,
        },
      ],
    };
    rec.tier2HitIds = [metadata.noise[0]];
    const score = await eval_(createFalseHitRateEvaluator(), rec);
    expect(score.score).toBe(1);
  });
});

describe('behaviour matches not tied to the report', () => {
  const planted = {
    labels: {
      plantedBehaviours: [{ chain: 'a', step: '1', techniques: ['T1059'], positiveDocIds: ['p1'] }],
    },
    report_class: 'R-beh-A',
    controls: { failures: [] },
  } as unknown as HuntMetadata;
  const cell = (phase: 'E0' | 'E+', behaviour: object): HuntRunRecord =>
    ({
      phase,
      runKey: 'R-beh[a]',
      reportClass: 'R-beh-A',
      chain: 'a',
      run: { behaviours: [{ executed: true, hit: false, technique_id: 'T1059', ...behaviour }] },
    }) as unknown as HuntRunRecord;
  const untied = (id: string) => ({
    reason: 'unlinked_to_report',
    row_count: 1,
    untied_hits: [{ _id: id, _index: 'logs-x' }],
  });
  const score = async (e: Evaluator<HuntExample, HuntRunRecord>, output: HuntRunRecord) =>
    (await e.evaluate({ output, metadata: planted, input: undefined, expected: output })).score;

  it('reports tied recall as not applicable when the report has no indicator to tie a hit', async () => {
    const tier2 = createSeededHitRecallTier2Evaluator();
    expect(await score(tier2, cell('E+', untied('p1')))).toBeNull();
  });

  it('still scores tied recall when the report carries indicators', async () => {
    const tier2 = createSeededHitRecallTier2Evaluator();
    const output = { ...cell('E+', {}), reportIocValues: ['evil.example'] };
    expect(await score(tier2, output)).toBe(0);
  });

  it('counts an untied match only when it points at the seeded attack', async () => {
    const recall = createUntiedMatchRecallEvaluator();
    expect(recall.name).toBe('HuntWatchUntiedBehaviourMatchRecall');
    expect(await score(recall, cell('E+', untied('p1')))).toBe(1);
    expect(await score(recall, cell('E+', untied('benign')))).toBe(0);
    expect(await score(recall, cell('E0', untied('p1')))).toBeNull();
  });

  const sampled = (ids: string[], rows: number) => ({
    reason: 'unlinked_to_report',
    row_count: rows,
    untied_hits: ids.map((_id) => ({ _id, _index: 'logs-x' })),
  });
  const others = Array.from({ length: 10 }, (_, i) => `benign-${i}`);

  it('does not score a miss when the sample leaves matched rows out', async () => {
    const recall = createUntiedMatchRecallEvaluator();
    expect(await score(recall, cell('E+', sampled(others, 30)))).toBeNull();
    expect(await score(recall, cell('E+', { reason: 'unlinked_to_report' }))).toBeNull();
  });

  it('scores a miss when the sample holds every matched row', async () => {
    expect(await score(createUntiedMatchRecallEvaluator(), cell('E+', sampled(others, 10)))).toBe(
      0
    );
  });

  it('scores a planted document found in a sample that leaves rows out', async () => {
    const found = sampled(['p1', ...others.slice(1)], 30);
    expect(await score(createUntiedMatchRecallEvaluator(), cell('E+', found))).toBe(1);
  });

  it('ignores an unfinished sample of an unrelated technique', async () => {
    const unrelated = { ...sampled(others, 30), technique_id: 'T1003' };
    expect(await score(createUntiedMatchRecallEvaluator(), cell('E+', unrelated))).toBe(0);
  });

  it('exposes untied matches on clean data', async () => {
    const clean = createUntiedMatchOnCleanDataEvaluator();
    expect(clean.name).toBe('HuntWatchUntiedBehaviourMatchOnCleanData');
    expect(await score(clean, cell('E0', untied('benign')))).toBe(1);
    expect(await score(clean, cell('E0', {}))).toBe(0);
    expect(await score(clean, cell('E0', { executed: false }))).toBeNull();
    expect(await score(clean, cell('E+', untied('p1')))).toBeNull();
  });
});

describe('untied matches on documents the clean data shares with the attack', () => {
  const twin = '00140285#0#negative';
  const other = '00140285#1#negative';
  const run = async (
    behaviours: Array<{ ids: string[]; rows?: number; limit?: boolean }>,
    phase: 'E-' | 'E0' = 'E-'
  ) => {
    const output: HuntRunRecord = {
      ...record({
        behaviours: behaviours.map(({ ids, rows = ids.length, limit }) => ({
          executed: true,
          hit: false,
          reason: 'unlinked_to_report',
          technique_id: 'T1003.001',
          row_count: rows,
          ...(limit ? { row_limit_reached: true } : {}),
          ...(ids.length > 0 ? { untied_hits: ids.map((_id) => ({ _id, _index: 'logs-x' })) } : {}),
        })),
      }),
      phase,
    };
    return createUntiedMatchOnCleanDataEvaluator().evaluate({
      output,
      metadata: {
        ...metadata,
        twinRetained: phase === 'E-' ? [twin] : [],
      } as unknown as HuntMetadata,
      input: undefined,
      expected: output,
    });
  };

  it('does not count a match only on retained twins', async () => {
    expect((await run([{ ids: [twin] }])).score).toBe(0);
  });

  it('counts a match that also touches another clean document', async () => {
    expect((await run([{ ids: [twin, other] }])).score).toBe(1);
  });

  it('counts such a behaviour beside a twin-only one', async () => {
    expect((await run([{ ids: [twin] }, { ids: [other] }])).score).toBe(1);
  });

  it.each([
    ['no sampled rows', { ids: [], rows: 3 }],
    ['fewer sampled rows than matched', { ids: [twin], rows: 11 }],
    ['the query row limit reached', { ids: [twin], limit: true }],
  ])('is not scored as clean with %s', async (_name, behaviour) => {
    const result = await run([behaviour]);
    expect(result.score).toBeNull();
    expect(result.label).toBe('n/a: untied match documents not identified');
  });

  it('counts an unidentified match in E0, which has no retained twins', async () => {
    expect((await run([{ ids: [], rows: 3 }], 'E0')).score).toBe(1);
  });
});

describe('Tier 2 hits on attack documents that carry no technique', () => {
  const unscorable = ['9a1a2dae', 'c74fd275'];
  const rate = async (ids: string[], rec: Partial<HuntRunRecord> = {}) =>
    eval_(createFalseHitRateEvaluator(), {
      ...record({
        behaviours: [
          {
            executed: true,
            hit: true,
            technique_id: 'T1003.001',
            hits: ids.map((_id) => ({ _id, _index: 'logs-x' })),
          },
        ],
      }),
      ...rec,
    });

  it.each(unscorable)('%s is planted with an empty technique list', (base) => {
    expect(labels.techOf[base]).toEqual([]);
    expect(labels.chainOf[base]).toEqual(expect.any(String));
  });

  it.each(unscorable)('a hit on %s is neither true nor false', async (base) => {
    expect((await rate([`${base}#0#positive`])).score).toBeNull();
    expect((await rate([`${base}#0#positive`, '00140285#0#positive'])).score).toBe(0);
    expect((await rate([`${base}#0#positive`, metadata.noise[0]])).score).toBe(1);
  });

  it('still counts an off-technique hit on a planted document that has techniques', async () => {
    const other = Object.keys(labels.techOf).find(
      (base) => base !== '00140285' && labels.techOf[base].includes('T1112')
    );
    expect((await rate([`${other ?? '97fc44d3'}#0#positive`])).score).toBe(1);
  });
});
