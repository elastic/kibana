/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { buildReportSpecs } from './report_documents';
import { loadManifest, loadSamples } from './load_corpus';
import { BACKGROUND_DOCS } from './background_events';
import { buildLabels, CONFIRM_INDICATORS } from '../datasets/labels';
import {
  createSeededHitRecallTier2Evaluator,
  createUntiedMatchRecallEvaluator,
  METRICS_EXAMPLE_COUNT,
} from '../evaluators/recall_false_hits';
import type { HuntRunRecord, HuntMetadata } from '../evaluators/run_record';
import { HUNT_REPORTS_PER_PHASE, PHASES } from '../harness/phases';

// The product's own report filter and Tier 1 predicate, loaded at test time.
const HUNT = '../../../../../plugins/alertzero/server/services/watches/hunt';
const { loadReportHuntContext } = jest.requireActual(`${HUNT}/common/load_report_context`);
const { isTier1SearchableIoc, IOC_FIELDS_BY_TYPE } = jest.requireActual(
  `${HUNT}/tier1/attribute_hits`
);

const manifest = loadManifest();
const samples = loadSamples();
const labels = buildLabels({ manifest, samples });
const specs = buildReportSpecs(manifest, samples, 'A');
const confirm = specs.filter((s) => s.reportClass === 'R-confirm');
const chains = confirm.map((s) => s.chain as string);

const searchedIocs = async (document: Record<string, unknown>) => {
  const esClient = {
    search: async () => ({
      hits: { hits: [{ _source: { extracted: { iocs: document['extracted.iocs'] } } }] },
    }),
  } as unknown as ElasticsearchClient;
  const context = await loadReportHuntContext({ esClient, spaceId: 'default', reportId: 'r' });
  return (context.iocs as Array<{ type: string; value: string }>).filter(isTier1SearchableIoc);
};

const valuesAt = (doc: unknown, path: string): string[] => {
  let cur: unknown = doc;
  for (const part of path.split('.')) cur = (cur as Record<string, unknown> | undefined)?.[part];
  return [cur].flat().filter((v): v is string => typeof v === 'string');
};
const carries = (doc: unknown, { type, value }: { type: string; value: string }) =>
  (IOC_FIELDS_BY_TYPE[type] as string[]).some((f) =>
    valuesAt(doc, f).some((v) => v.toLowerCase() === value.toLowerCase())
  );

const attackDocs = Object.values(samples).flatMap((s) =>
  (s.positive?.docs ?? []).map((d) => d.doc)
);
const cleanDocs = [
  ...Object.values(samples).flatMap((s) => [
    ...(s.negative?.docs ?? []).map((d) => d.doc),
    ...(s.fixtures ?? []).flatMap((f) => (f.doc ? [f.doc] : [])),
  ]),
  ...BACKGROUND_DOCS.map((d) => d.doc),
];

const strings = (value: unknown): string[] =>
  typeof value === 'object' && value !== null
    ? Object.values(value).flatMap(strings)
    : [String(value).toLowerCase()];

// Clean documents allowed to name an indicator, in fields Tier 1 does not search.
const NAMED_ON_CLEAN_DATA: Record<string, unknown[]> = {
  // identical to its attack document, so a match on it is not counted as a false hit
  'bits-mshta': [samples['c2d90150_mshta_network.json'].negative?.docs?.[0]?.doc],
  // the threat-intel entry that declares the domain bad: not telemetry
  'encoded-powershell': [samples['custom_ti_domain_match.json'].fixtures?.[0]?.doc],
};

const chainBehaviours = (chain: string) =>
  labels.plantedBehaviours.filter((p) => p.chain === chain && p.techniques.length > 0);

const cell = (spec: (typeof specs)[number], behaviours: unknown[], gaps: unknown[] = []) =>
  ({
    runKey: spec.runKey,
    phase: 'E+',
    reportClass: spec.reportClass,
    chain: spec.chain,
    reportIocValues: (spec.document['extracted.iocs'] as Array<{ value: string }>).map(
      (i) => i.value
    ),
    run: { tier1_status: 'environment_hits_found', behaviours, tier2_incomplete: gaps },
  }) as unknown as HuntRunRecord;

const score = async (
  evaluator: ReturnType<typeof createSeededHitRecallTier2Evaluator>,
  output: HuntRunRecord
) =>
  (
    await evaluator.evaluate({
      output,
      metadata: { labels, controls: { failures: [] } } as unknown as HuntMetadata,
      input: undefined,
      expected: output,
    })
  ).score;

const confirmed = (chain: string, skip: string[] = []) =>
  chainBehaviours(chain)
    .filter((p) => !skip.includes(p.step))
    .map((p) => ({
      executed: true,
      hit: true,
      technique_id: p.techniques[0],
      row_count: p.positiveDocIds.length,
      hits: p.positiveDocIds.map((_id) => ({ _id, _index: 'logs-x' })),
    }));

describe('reports that carry behaviour text and one indicator', () => {
  it('plans 19 reports and 57 examples', () => {
    expect(specs).toHaveLength(19);
    expect(HUNT_REPORTS_PER_PHASE).toBe(19);
    expect(METRICS_EXAMPLE_COUNT).toBe(19 * PHASES.length);
    expect(chains).toEqual(manifest.chains.map((c) => c.key));
  });

  it('names an indicator for exactly the manifest chains', () => {
    expect(Object.keys(CONFIRM_INDICATORS).sort()).toEqual(
      manifest.chains.map((c) => c.key).sort()
    );
  });

  it.each(chains)('%s: has the behaviour report text and one searched indicator', async (chain) => {
    const spec = confirm.find((s) => s.chain === chain)!;
    const behaviour = specs.find((s) => s.runKey === `R-beh[${chain}]`)!;
    expect(spec.document['content.body_text']).toBe(behaviour.document['content.body_text']);
    expect(await searchedIocs(spec.document)).toHaveLength(1);
  });

  it.each(chains)('%s: the indicator is on attack data and on no clean data', async (chain) => {
    const [ioc] = await searchedIocs(confirm.find((s) => s.chain === chain)!.document);
    expect(attackDocs.filter((d) => carries(d, ioc)).length).toBeGreaterThan(0);
    const named = cleanDocs.filter((d) => strings(d).some((v) => v.includes(ioc.value)));
    expect(named).toEqual(NAMED_ON_CLEAN_DATA[chain] ?? []);
  });

  it.each(chains)('%s: scores tier 2 recall 1 when confirmed and 0 when not', async (chain) => {
    const spec = confirm.find((s) => s.chain === chain)!;
    const recall = createSeededHitRecallTier2Evaluator();
    expect(await score(recall, cell(spec, confirmed(chain)))).toBe(1);
    expect(await score(recall, cell(spec, []))).toBe(0);
    expect(await score(createUntiedMatchRecallEvaluator(), cell(spec, []))).toBeNull();
  });

  it('leaves out a planted behaviour the product cannot confirm', async () => {
    const spec = confirm.find((s) => s.chain === 'encoded-powershell')!;
    const offHost = chainBehaviours('encoded-powershell')
      .filter((p) =>
        p.positiveDocIds.every((id) => labels.docEntities[id]?.host === 'srv-files-02')
      )
      .map((p) => p.step);
    expect(offHost.length).toBeGreaterThan(0);
    const output = cell(spec, confirmed('encoded-powershell', offHost));
    expect(await score(createSeededHitRecallTier2Evaluator(), output)).toBe(1);
  });

  it('does not score a miss when a related hit lists only some of its rows', async () => {
    const spec = confirm.find((s) => s.chain === 'linux-curl')!;
    const [first] = confirmed('linux-curl');
    const recall = createSeededHitRecallTier2Evaluator();
    const partial = { ...first, hits: [{ _id: 'background#0', _index: 'logs-x' }], row_count: 80 };
    expect(await score(recall, cell(spec, [partial]))).toBeNull();
    expect(await score(recall, cell(spec, [{ ...partial, row_count: 1 }]))).toBe(0);
  });

  // What the product returns for a capped match with no row on an indicator asset.
  const untied = (chain: string) => {
    const [{ technique_id: techniqueId }] = confirmed(chain);
    const behaviour = {
      executed: true,
      hit: false,
      reason: 'unlinked_to_report',
      technique_id: techniqueId,
      row_count: 100,
      row_limit_reached: true,
      untied_hits: [{ _id: 'background#0', _index: 'logs-x' }],
    };
    const gap = { reason: 'unlinked_to_report', technique_id: techniqueId };
    const failedSecondLook = { reason: 'execute_failed', technique_id: techniqueId };
    return { behaviour, gap, failedSecondLook };
  };

  it('does not score a miss when the second look at a capped untied match failed', async () => {
    const spec = confirm.find((s) => s.chain === 'linux-curl')!;
    const { behaviour, gap, failedSecondLook } = untied('linux-curl');
    const output = cell(spec, [behaviour], [gap, failedSecondLook]);
    expect(await score(createSeededHitRecallTier2Evaluator(), output)).toBeNull();
  });

  it('scores a miss when the second look at a capped untied match succeeded', async () => {
    const spec = confirm.find((s) => s.chain === 'linux-curl')!;
    const { behaviour, gap } = untied('linux-curl');
    const elsewhere = { reason: 'execute_failed', technique_id: 'T9999' };
    const output = cell(spec, [behaviour], [gap, elsewhere]);
    expect(await score(createSeededHitRecallTier2Evaluator(), output)).toBe(0);
  });

  // A match can also stay untied with every row listed, when the rows show no usable host.
  const unchecked = (listed: string) => {
    const { behaviour, gap, failedSecondLook } = untied('linux-curl');
    const complete = {
      ...behaviour,
      row_count: 1,
      row_limit_reached: undefined,
      untied_hits: [{ _id: listed, _index: 'logs-x' }],
    };
    const spec = confirm.find((s) => s.chain === 'linux-curl')!;
    return cell(spec, [complete], [gap, failedSecondLook]);
  };

  it('does not score a miss when an unchecked untied match lists the attack document', async () => {
    const [{ hits }] = confirmed('linux-curl');
    const output = unchecked(hits[0]._id);
    expect(await score(createSeededHitRecallTier2Evaluator(), output)).toBeNull();
  });

  it('scores a miss when a complete unchecked untied match lists only other documents', async () => {
    const output = unchecked('background#0');
    expect(await score(createSeededHitRecallTier2Evaluator(), output)).toBe(0);
  });
});
