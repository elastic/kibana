/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { planRecords } from './render';
import type { PlannedRecord } from './render';
import { CLOUD_PACK } from './packs/cloud_pack';
import { GENEVE_PACK } from './packs/geneve_pack';
import { NOVELTY_PACK } from './packs/novelty_rules';
import { THIN_PACK } from './packs/thin_pack';
import {
  CRITICALITY_FIELD,
  ENRICHMENT_RATES,
  enrichmentClassOf,
  GROUPS_FIELD,
  MANAGED_ADDRESS_FIELD,
  RISK_FIELD,
} from './structural_enrichment';
import type { EnrichmentClass } from './structural_enrichment';

const PACK = [...CLOUD_PACK, ...THIN_PACK, ...GENEVE_PACK, ...NOVELTY_PACK];
const plain = planRecords(PACK);
const enriched = planRecords(PACK, { enrichment: true });
const FIELDS = [CRITICALITY_FIELD, RISK_FIELD, GROUPS_FIELD, MANAGED_ADDRESS_FIELD];

const share = (
  entries: PlannedRecord[],
  cls: EnrichmentClass,
  test: (entry: PlannedRecord) => boolean
): number => {
  const own = entries.filter((entry) => enrichmentClassOf(entry.scenario) === cls);
  return own.filter(test).length / own.length;
};

describe('structural enrichment', () => {
  it('leaves every planned field as it was when it is not asked for', () => {
    const carrying = plain.filter((entry) => FIELDS.some((field) => field in entry.fields));
    expect(carrying.length).toBeGreaterThan(0);
    expect(carrying.every((entry) => entry.scenario.rule.source === 'custom')).toBe(true);
    expect(planRecords(PACK).map((entry) => entry.fields)).toEqual(plain.map((e) => e.fields));
  });

  it('plans the same enrichment every time and never changes a field the scenario sets itself', () => {
    const again = planRecords(PACK, { enrichment: true });
    expect(again.map((entry) => entry.fields)).toEqual(enriched.map((entry) => entry.fields));
    enriched.forEach((entry, at) => {
      for (const [field, value] of Object.entries(plain[at].fields)) {
        expect(entry.fields[field]).toEqual(value);
      }
    });
  });

  it('adds the managed-address field only where the record has a source address', () => {
    for (const entry of enriched) {
      expect(MANAGED_ADDRESS_FIELD in entry.fields).toBe('source.ip' in entry.fields);
    }
  });

  it.each(Object.keys(ENRICHMENT_RATES) as EnrichmentClass[])(
    'draws %s records at the stated unmanaged and high-risk rates',
    (cls) => {
      const withAddress = enriched.filter((entry) => MANAGED_ADDRESS_FIELD in entry.fields);
      const rates = ENRICHMENT_RATES[cls];
      expect(
        share(withAddress, cls, (entry) => entry.fields[MANAGED_ADDRESS_FIELD] === false)
      ).toBeCloseTo(rates.unmanaged, 1);
      expect(
        share(enriched, cls, (entry) =>
          ['High', 'Critical'].includes(String(entry.fields[RISK_FIELD]))
        )
      ).toBeCloseTo(rates.highRisk, 1);
    }
  );

  it('keeps both labels on both sides of every enrichment value, so no value names the label', () => {
    for (const field of FIELDS) {
      const values = new Set(enriched.map((entry) => JSON.stringify(entry.fields[field])));
      for (const value of values) {
        const labels = new Set(
          enriched
            .filter((entry) => JSON.stringify(entry.fields[field]) === value)
            .map((entry) => entry.scenario.truth)
        );
        expect(labels.has('attack') || value === 'undefined').toBe(true);
        expect(labels.has('benign') || labels.has('expected_middle') || value === 'undefined').toBe(
          true
        );
      }
    }
  });

  it('gives attacks a higher unmanaged share than hard benign twins, and those a higher one than routine records', () => {
    const withAddress = enriched.filter((entry) => MANAGED_ADDRESS_FIELD in entry.fields);
    const unmanaged = (cls: EnrichmentClass): number =>
      share(withAddress, cls, (entry) => entry.fields[MANAGED_ADDRESS_FIELD] === false);
    expect(unmanaged('attack')).toBeGreaterThan(unmanaged('hard_benign'));
    expect(unmanaged('hard_benign')).toBeGreaterThan(unmanaged('routine'));
  });
});
