/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  flattenDoc,
  mitreOf,
  normalizeAlert,
  planRecords,
  ruleContextOf,
  toRecord,
} from './render';
import type { PlannedRecord } from './render';
import { CLOUD_PACK } from './packs/cloud_pack';

const scenario = CLOUD_PACK[0];

const alertSource = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  '@timestamp': '2026-12-16T10:00:00.000Z',
  'kibana.alert.uuid': 'random-uuid',
  'kibana.alert.rule.uuid': 'ephemeral-preview-id',
  'kibana.alert.rule.name': 'AWS CloudTrail Log Suspended',
  'kibana.alert.rule.description': 'Identifies suspension of a trail.',
  'kibana.alert.rule.rule_id': scenario.rule.ruleId,
  'kibana.alert.rule.false_positives': ['An admin may suspend a trail.'],
  'kibana.alert.rule.note': 'Investigation guide',
  'kibana.alert.rule.threat': [
    {
      framework: 'MITRE ATT&CK',
      tactic: { name: 'Defense Evasion' },
      technique: [{ name: 'Impair Defenses' }],
    },
  ],
  'kibana.alert.rule.parameters': {
    language: 'kuery',
    query: 'event.action: StopLogging',
    version: 220,
  },
  'kibana.alert.rule.immutable': false,
  'kibana.alert.original_event.ingested': '2026-12-16T10:00:03Z',
  'kibana.alert.reason': 'cloud event by svc-reporting-legacy',
  labels: { pack: 'alert-triage-testbed', rec: 'x#0' },
  event: { action: 'StopLogging', ingested: '2026-12-16T10:00:03Z' },
  user: { name: 'svc-reporting-legacy' },
  ...overrides,
});

const planned: PlannedRecord = {
  key: `${scenario.id}#0`,
  scenario,
  variantIndex: 0,
  fields: scenario.fields,
  timestamp: '2026-12-03T03:12:44.000Z',
  events: [{}],
};

describe('normalizeAlert', () => {
  const alert = normalizeAlert(alertSource(), scenario.rule.ruleId, planned.timestamp);

  it('removes the fields that change on every build, so the corpus hash is stable', () => {
    for (const key of [
      'kibana.alert.uuid',
      'kibana.alert.original_event.ingested',
      'event.ingested',
    ]) {
      expect(Object.keys(alert)).not.toContain(key);
    }
    expect(alert['kibana.alert.rule.uuid']).toBe(scenario.rule.ruleId);
    expect(alert['@timestamp']).toBe(planned.timestamp);
  });

  it('files the managed-address stand-in under the alert context namespace, where the detection engine would put it', () => {
    const enriched = normalizeAlert(
      { ...alertSource(), network_enrichment: { source_ip: { managed: false } } },
      scenario.rule.ruleId,
      planned.timestamp
    );
    expect(enriched['kibana.alert.context.source_ip.managed']).toBe(false);
    expect(Object.keys(enriched).some((key) => key.startsWith('network_enrichment'))).toBe(false);
  });

  it('removes the labels that give the scenario away', () => {
    expect(Object.keys(alert).some((key) => key.startsWith('labels'))).toBe(false);
  });

  it('keeps rule context out of the alert, so an arm without context cannot see it', () => {
    for (const key of [
      'kibana.alert.rule.description',
      'kibana.alert.rule.threat',
      'kibana.alert.rule.note',
      'kibana.alert.rule.false_positives',
    ]) {
      expect(Object.keys(alert)).not.toContain(key);
    }
  });

  it('keeps what a triager sees: rule name, actor and reason', () => {
    expect(alert['kibana.alert.rule.name']).toBe('AWS CloudTrail Log Suspended');
    expect(alert['user.name']).toBe('svc-reporting-legacy');
    expect(alert['kibana.alert.reason']).toContain('svc-reporting-legacy');
  });

  it('is the same for the same alert, whatever the key order', () => {
    const reordered = Object.fromEntries(Object.entries(alertSource()).reverse());
    expect(normalizeAlert(reordered, scenario.rule.ruleId, planned.timestamp)).toEqual(alert);
  });
});

describe('rule context', () => {
  it('is read from the alert and pinned to the prebuilt rule id', () => {
    const rule = ruleContextOf(alertSource(), scenario);
    expect(rule).toMatchObject({
      source: 'prebuilt_unmodified',
      uuid: scenario.rule.ruleId,
      ruleId: scenario.rule.ruleId,
      version: 220,
      description: 'Identifies suspension of a trail.',
      query: 'event.action: StopLogging',
      falsePositives: ['An admin may suspend a trail.'],
      investigationGuide: 'Investigation guide',
    });
    expect(rule.mitre).toEqual([{ tactic: 'Defense Evasion', technique: 'Impair Defenses' }]);
  });

  it('reads MITRE data from nested and flat alert shapes alike', () => {
    expect(mitreOf(alertSource())).toHaveLength(1);
  });
});

describe('toRecord', () => {
  it('uses the scenario label, never an opinion from the alert', () => {
    const attack = toRecord(
      { ...planned, scenario: { ...scenario, truth: 'attack' } },
      alertSource(),
      's'
    );
    const benign = toRecord(
      { ...planned, scenario: { ...scenario, truth: 'benign' } },
      alertSource(),
      's'
    );
    expect([attack.truth, benign.truth]).toEqual(['attack', 'benign']);
  });

  it('gives a rule one split in total, so no rule has scenarios in both splits', () => {
    const splits = new Set(
      CLOUD_PACK.filter((entry) => entry.rule.ruleId === scenario.rule.ruleId).map(
        (entry) => toRecord({ ...planned, scenario: entry }, alertSource(), 's').split
      )
    );
    expect(splits.size).toBe(1);
  });

  it('carries the planned enrichment onto an alert that kept only aggregation output', () => {
    const enriched = planRecords([scenario], { enrichment: true })[0];
    const record = toRecord(enriched, alertSource(), 's');
    expect(record.alert['kibana.alert.context.source_ip.managed']).toBe(
      enriched.enrichment?.['network_enrichment.source_ip.managed']
    );
    expect(record.alert['user.asset.criticality']).toBe(
      enriched.enrichment?.['user.asset.criticality']
    );
    expect(record.alert['user.risk.calculated_level']).toBe(
      enriched.enrichment?.['user.risk.calculated_level']
    );
  });

  it('keeps a value the preview alert already carries, and adds only what it lacks', () => {
    const enriched = planRecords([scenario], { enrichment: true })[0];
    const carried = alertSource({
      user: { name: 'svc-reporting-legacy', asset: { criticality: 'kept-from-event' } },
    });
    const withPlan = toRecord(enriched, carried, 's');
    const withoutPlan = toRecord({ ...enriched, enrichment: undefined }, carried, 's');
    expect(withPlan.alert['user.asset.criticality']).toBe('kept-from-event');
    expect(withPlan.alert['user.risk.calculated_level']).toBeDefined();
    expect(withoutPlan.alert['user.risk.calculated_level']).toBeUndefined();
  });

  it('marks provisional and names its origin', () => {
    const record = toRecord(planned, alertSource(), 's');
    expect(record.provisional).toBe(true);
    expect(record.origin).toBe(`cloud_pack:${planned.key}`);
  });
});

describe('flattenDoc', () => {
  it('flattens objects and keeps arrays whole', () => {
    expect(flattenDoc({ a: { b: 1, c: [1, 2] }, d: 'x' })).toEqual({
      'a.b': 1,
      'a.c': [1, 2],
      d: 'x',
    });
  });
});

describe('normalizeAlert for aggregated alerts', () => {
  const thresholdAlert = (runTime: string): Record<string, unknown> =>
    alertSource({
      'kibana.alert.original_time': runTime,
      'kibana.alert.threshold_result': { count: 14, from: runTime },
    });

  it('drops the run-time stamps of a threshold alert so two renders hash the same', () => {
    const first = normalizeAlert(
      thresholdAlert('2026-12-16T10:26:40.000Z'),
      scenario.rule.ruleId,
      planned.timestamp
    );
    const second = normalizeAlert(
      thresholdAlert('2026-12-16T10:26:52.000Z'),
      scenario.rule.ruleId,
      planned.timestamp
    );
    expect(second).toEqual(first);
    expect(first['kibana.alert.threshold_result.count']).toBe(14);
  });

  it('drops the run-time stamp of a sequence alert but keeps it on its building blocks', () => {
    const sequence = (runTime: string, extra: Record<string, unknown> = {}) =>
      normalizeAlert(
        alertSource({
          'kibana.alert.group.id': 'g1',
          'kibana.alert.original_time': runTime,
          ...extra,
        }),
        scenario.rule.ruleId,
        planned.timestamp
      );
    expect(sequence('2026-12-16T11:19:06.550Z')).toEqual(sequence('2026-12-16T11:21:04.205Z'));
    expect(sequence('2026-12-16T11:19:06.550Z')).not.toHaveProperty(['kibana.alert.group.id']);
    const block = { 'kibana.alert.building_block_type': 'default' };
    expect(sequence('2026-12-16T11:19:06.550Z', block)).not.toEqual(
      sequence('2026-12-16T11:21:04.205Z', block)
    );
  });

  it('keeps the event time of a query alert, which is part of what the alert says', () => {
    const kept = normalizeAlert(
      alertSource({ 'kibana.alert.original_time': '2026-12-03T03:12:44.000Z' }),
      scenario.rule.ruleId,
      planned.timestamp
    );
    expect(kept['kibana.alert.original_time']).toBe('2026-12-03T03:12:44.000Z');
  });
});
