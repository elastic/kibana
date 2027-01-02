/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CorpusRecord } from '@kbn/alert-triage-testbed';
import { INVENTORY_NOTE, buildDecisionRequest } from './decision_input';
import { enrichmentLinesOf, enrichmentOf, knownToOrgLinesOf } from './enrichment';
import type { EnrichmentSetting, KnownToOrgSetting } from './enrichment';
import { buildPlan } from './plan';
import type { PlanOptions } from './plan';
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

describe('synthetic known-to-the-organisation lines', () => {
  const withIdentity = (truth: CorpusRecord['truth'], count: number): CorpusRecord[] =>
    Array.from({ length: count }, (_, at) =>
      attackRecord({
        id: `${truth}-${at}`,
        scenarioId: `s-${truth}-${at}`,
        truth,
        alert: { 'user.name': `u${at}`, 'source.ip': '192.0.2.5' },
      })
    );
  const knownShare = (rows: CorpusRecord[], setting: KnownToOrgSetting): number =>
    rows.filter((row) =>
      knownToOrgLinesOf(row, setting).some(
        ([field, text]) => field === 'inventory.source_ip' && text === 'known to the organisation'
      )
    ).length / rows.length;
  const attacks = withIdentity('attack', 2000);
  const benign = withIdentity('benign', 2000);

  it('knows benign alerts far more often than attacks when informative', () => {
    expect(knownShare(benign, 'informative')).toBeGreaterThan(0.85);
    expect(knownShare(attacks, 'informative')).toBeLessThan(0.25);
  });

  it('lets about half of the attacks look known when attackers use known accounts', () => {
    expect(knownShare(attacks, 'attackers_known')).toBeGreaterThan(0.45);
    expect(knownShare(attacks, 'attackers_known')).toBeLessThan(0.55);
    expect(knownShare(benign, 'attackers_known')).toBeGreaterThan(0.85);
  });

  it('knows both labels at the same rate in the uninformative control', () => {
    expect(
      Math.abs(knownShare(benign, 'uninformative') - knownShare(attacks, 'uninformative'))
    ).toBeLessThan(0.05);
  });

  it('writes a line only for a field the alert has and repeats the same answer for the same alert', () => {
    expect(knownToOrgLinesOf(benign[0], 'informative').map(([field]) => field)).toEqual([
      'inventory.source_ip',
      'inventory.user',
    ]);
    expect(knownToOrgLinesOf(attackRecord({ alert: {} }), 'informative')).toEqual([]);
    expect(knownToOrgLinesOf(benign[1], 'partial')).toEqual(
      knownToOrgLinesOf(benign[1], 'partial')
    );
  });

  it('adds the lines to the request and names the setting in the variant key', () => {
    const row = benign[0];
    const base = { fields: 'analysis', redact: false, context: 'name' } as const;
    expect(buildDecisionRequest([row], base).input).not.toContain('inventory.');
    expect(buildDecisionRequest([row], { ...base, knownToOrg: 'informative' }).input).toContain(
      'inventory.source_ip'
    );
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
      knownToOrg: 'partial',
    });
    expect(plan.variants.map((v) => v.variantKey)).toEqual([
      'decision|fields=analysis|context=name|redact=off|known=partial|batch=1',
    ]);
  });
});

describe('inventory note', () => {
  const row = attackRecord({ alert: { 'user.name': 'u1', 'source.ip': '192.0.2.5' } });
  const base = {
    fields: 'analysis',
    redact: false,
    context: 'name',
    knownToOrg: 'informative',
  } as const;
  const options: PlanOptions = {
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
    knownToOrg: 'informative',
  };

  it('adds the sentence to the verdict instruction only when asked', () => {
    expect(JSON.stringify(buildDecisionRequest([row], base).questions)).not.toContain(
      INVENTORY_NOTE
    );
    expect(
      JSON.stringify(buildDecisionRequest([row], { ...base, inventoryNote: true }).questions)
    ).toContain(INVENTORY_NOTE);
  });

  it('gives the note its own variant key', () => {
    const keys = buildPlan([row], { ...options, inventoryNote: true }).variants.map(
      (v) => v.variantKey
    );
    expect(keys).toEqual([
      'decision|fields=analysis|context=name|redact=off|known=informative|note=inventory|batch=1',
    ]);
  });
});
