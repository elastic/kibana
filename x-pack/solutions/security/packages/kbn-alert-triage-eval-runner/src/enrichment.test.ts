/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CorpusRecord } from '@kbn/alert-triage-testbed';
import { buildDecisionRequest } from './decision_input';
import { enrichmentLinesOf, enrichmentOf } from './enrichment';
import type { EnrichmentSetting } from './enrichment';
import { buildPlan } from './plan';
import { attackRecord } from './test_helpers';

const records = (truth: CorpusRecord['truth'], count: number): CorpusRecord[] =>
  Array.from({ length: count }, (_, at) =>
    attackRecord({ id: `${truth}-${at}`, scenarioId: `s-${truth}-${at}`, truth })
  );

const suspiciousShare = (rows: CorpusRecord[], setting: EnrichmentSetting): number =>
  rows.filter((row) => enrichmentOf(row, setting).suspicious).length / rows.length;

describe('synthetic source-address enrichment', () => {
  const attacks = records('attack', 2000);
  const benign = records('benign', 2000);

  it('gives the same enrichment for the same alert every time', () => {
    expect(enrichmentOf(attacks[3], 'informative')).toEqual(
      enrichmentOf(attacks[3], 'informative')
    );
  });

  it('flags attacks far more often than benign alerts when informative', () => {
    expect(suspiciousShare(attacks, 'informative')).toBeGreaterThan(0.7);
    expect(suspiciousShare(benign, 'informative')).toBeLessThan(0.12);
  });

  it('flags both labels at the same rate in the uninformative control', () => {
    const gap =
      suspiciousShare(attacks, 'uninformative') - suspiciousShare(benign, 'uninformative');
    expect(Math.abs(gap)).toBeLessThan(0.05);
  });

  it('writes two enrichment fields when the alert has a source address and none when it has not', () => {
    expect(enrichmentLinesOf(benign[0], 'informative').map(([field]) => field)).toEqual([
      'enrichment.source_ip.network_type',
      'enrichment.source_ip.reputation',
    ]);
    const bare = attackRecord({ alert: { 'user.name': 'u1' } });
    expect(enrichmentLinesOf(bare, 'informative')).toEqual([]);
  });
});

describe('enrichment in the request and the plan', () => {
  const base = { fields: 'analysis', redact: false, context: 'name' } as const;
  const row = attackRecord({ alert: { 'user.name': 'u1', 'source.ip': '192.0.2.5' } });

  it('adds enrichment lines only when a setting is given', () => {
    expect(buildDecisionRequest([row], base).input).not.toContain('enrichment.');
    expect(buildDecisionRequest([row], { ...base, enrichment: 'informative' }).input).toContain(
      'enrichment.source_ip.reputation'
    );
  });

  it('gives each enrichment setting its own variant key', () => {
    const plan = buildPlan([row], {
      target: 'decision',
      split: 'test',
      includeMiddle: false,
      seed: 's',
      batchSize: 1,
      repeats: 1,
      fields: ['analysis'],
      contexts: ['name'],
      redact: [false],
      arms: ['alert_only'],
      esql: [false],
      enrichments: ['informative', 'uninformative'],
    });
    expect(plan.variants.map((v) => v.variantKey)).toEqual([
      'decision|fields=analysis|context=name|redact=off|enrichment=informative|batch=1',
      'decision|fields=analysis|context=name|redact=off|enrichment=uninformative|batch=1',
    ]);
  });
});
