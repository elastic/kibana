/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isModelProvenance } from './schema';
import { attackRecord, twinRecord } from './test_helpers';
import { validateManifest, validateRecords } from './validate';
import { buildManifest } from './corpus_io';

const codes = (records: Parameters<typeof validateRecords>[0]) =>
  validateRecords(records).map((found) => found.code);

describe('validateRecords', () => {
  it('accepts an attack with a well-formed twin', () => {
    expect(
      validateRecords([attackRecord(), twinRecord()]).filter((i) => i.level === 'error')
    ).toEqual([]);
  });

  it('rejects a twin that does not differ from its base in a declared indicator', () => {
    const twin = twinRecord({
      alert: { 'user.name': 'mallory', 'user.target.name': 'new-hire', 'source.ip': '192.0.2.10' },
    });
    const unchanged = validateRecords([attackRecord(), twin]).filter(
      (found) => found.code === 'twin_indicator_unchanged'
    );
    expect(unchanged.map((found) => found.message)).toEqual([
      'user.name is the same as in the base',
    ]);
  });

  it('rejects a twin that declares no changed indicator', () => {
    const twin = twinRecord({
      variant: {
        kind: 'lookalike',
        baseScenarioId: 'scenario-attack',
        changedIndicators: [],
        twinClass: 'hard',
      },
    });
    expect(codes([attackRecord(), twin])).toContain('twin_indicators_undeclared');
  });

  it('rejects a hard twin without a base and a twin whose base is not an attack', () => {
    const orphan = twinRecord({
      variant: { kind: 'lookalike', changedIndicators: [], twinClass: 'hard' },
    });
    expect(codes([attackRecord(), orphan])).toContain('twin_base_missing');
    const onBenign = twinRecord({
      id: 'twin-2',
      scenarioId: 'scenario-twin-2',
      variant: {
        kind: 'lookalike',
        baseScenarioId: 'scenario-twin',
        changedIndicators: ['user.name'],
        twinClass: 'hard',
      },
    });
    expect(codes([attackRecord(), twinRecord(), onBenign])).toContain('twin_base_missing');
  });

  it('keeps a twin in the split of its base so a scenario cannot leak across dev and test', () => {
    expect(codes([attackRecord(), twinRecord({ split: 'dev' })])).toContain('split_inconsistent');
    expect(
      codes([attackRecord(), attackRecord({ id: 'attack-2', split: 'dev', alert: { a: 1 } })])
    ).toContain('split_inconsistent');
  });

  it('rejects duplicate ids and duplicate alert documents, except between expected_middle records', () => {
    expect(codes([attackRecord(), attackRecord()])).toEqual(
      expect.arrayContaining(['duplicate_id', 'duplicate_alert'])
    );
    const copy = attackRecord({ id: 'attack-2', scenarioId: 'scenario-2' });
    expect(codes([attackRecord(), copy])).toContain('duplicate_alert');
    const middleA = attackRecord({ id: 'm-a', scenarioId: 'm', truth: 'expected_middle' });
    const middleB = attackRecord({ id: 'm-b', scenarioId: 'm', truth: 'expected_middle' });
    expect(codes([middleA, middleB])).not.toContain('duplicate_alert');
  });

  it('requires rule name and description, and a pin for an unmodified prebuilt rule', () => {
    const noContext = attackRecord({ rule: { ...attackRecord().rule, description: '' } });
    expect(codes([noContext])).toContain('rule_context_missing');
    const unpinned = attackRecord({
      rule: { ...attackRecord().rule, source: 'prebuilt_unmodified' },
    });
    expect(codes([unpinned])).toContain('rule_pin_missing');
    const pinned = attackRecord({
      rule: { ...attackRecord().rule, source: 'prebuilt_unmodified', ruleId: 'abc', version: 3 },
    });
    expect(codes([pinned])).not.toContain('rule_pin_missing');
  });

  it('only warns when query or MITRE data is missing', () => {
    const thin = attackRecord({ rule: { ...attackRecord().rule, query: undefined, mitre: [] } });
    const found = validateRecords([thin]);
    expect(found.map((i) => [i.code, i.level])).toEqual([
      ['rule_query_missing', 'warning'],
      ['rule_mitre_missing', 'warning'],
    ]);
  });

  it('rejects labels that contradict the variant kind', () => {
    expect(
      codes([attackRecord({ variant: { kind: 'lookalike', changedIndicators: [] } })])
    ).toContain('label_inconsistent');
    expect(codes([attackRecord({ id: 'b', scenarioId: 'b', truth: 'benign' })])).toContain(
      'label_inconsistent'
    );
    expect(codes([attackRecord({ derivedFromContext: true })])).toContain('derived_flag_on_attack');
  });

  it('accepts real alerts as a provenance that no model wrote', () => {
    const real = attackRecord({ provenance: 'real' });
    expect(codes([real])).not.toContain('invalid_field');
    expect(isModelProvenance(real.provenance)).toBe(false);
  });

  it('reports unknown enum values and stops before cross-record checks', () => {
    const bad = attackRecord({ provenance: 'guess' as never });
    expect(codes([bad])).toEqual(['invalid_field']);
  });
});

describe('validateManifest', () => {
  it('detects a record changed after the manifest was written', () => {
    const records = [attackRecord(), twinRecord()];
    const manifest = buildManifest(records, 'seed');
    expect(validateManifest(records, manifest)).toEqual([]);
    const edited = [records[0], twinRecord({ truth: 'expected_middle' })];
    expect(validateManifest(edited, manifest).map((i) => i.code)).toEqual(['manifest_mismatch']);
  });
});
