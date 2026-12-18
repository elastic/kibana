/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { planRecords } from '../render';
import { assignSplit } from '../split';
import { THIN_PACK } from './thin_pack';

const RULE_TYPES = ['threshold', 'esql', 'new_terms'] as const;

describe('THIN_PACK authoring invariants', () => {
  const byId = new Map(THIN_PACK.map((scenario) => [scenario.id, scenario]));
  const ruleIds = [...new Set(THIN_PACK.map((scenario) => scenario.rule.ruleId))];

  it('covers three rules of each aggregate type, so criterion 2b can be met', () => {
    for (const type of RULE_TYPES) {
      const rules = new Set(
        THIN_PACK.filter((scenario) => scenario.rule.type === type).map(
          (scenario) => scenario.rule.ruleId
        )
      );
      expect(rules.size).toBeGreaterThanOrEqual(3);
    }
  });

  it('marks every ES|QL rule as an aggregation and no other type', () => {
    for (const scenario of THIN_PACK) {
      expect(Boolean(scenario.rule.aggregation)).toBe(scenario.rule.type === 'esql');
    }
  });

  it('puts at least three rules of each aggregate type in the test split, where criterion 2b is counted', () => {
    for (const type of RULE_TYPES) {
      const inTest = new Set(
        THIN_PACK.filter(
          (scenario) =>
            scenario.rule.type === type &&
            assignSplit(scenario.rule.ruleId, 'alert-triage-testbed-v1') === 'test'
        ).map((scenario) => scenario.rule.ruleId)
      );
      expect(inTest.size).toBeGreaterThanOrEqual(3);
    }
  });

  it('gives every rule an attack, a stealth attack and three twins of three kinds', () => {
    for (const ruleId of ruleIds) {
      const own = THIN_PACK.filter((scenario) => scenario.rule.ruleId === ruleId);
      expect(own.filter((scenario) => scenario.truth === 'attack')).toHaveLength(2);
      const twins = own.filter((scenario) => scenario.truth === 'benign');
      expect(new Set(twins.map((twin) => twin.variantKind)).size).toBe(3);
      expect(twins.every((twin) => twin.twinClass === 'hard')).toBe(true);
    }
  });

  it('declares changed indicators for every twin, drawn from the alert and not the event', () => {
    for (const twin of THIN_PACK.filter((scenario) => scenario.truth === 'benign')) {
      expect(twin.changedIndicators.length).toBeGreaterThan(0);
      expect(byId.get(twin.baseScenarioId ?? '')?.truth).toBe('attack');
    }
    const aggregated = THIN_PACK.filter(
      (scenario) => scenario.rule.type !== 'new_terms' && scenario.truth === 'benign'
    );
    for (const twin of aggregated) {
      expect(
        twin.changedIndicators.every((key) =>
          /^(Esql\.|kibana\.alert\.threshold_result\.|user\.name$|source\.|cloud\.|okta\.)/.test(
            key
          )
        )
      ).toBe(true);
    }
  });

  it('gives every aggregated variant its own group value, since the alert carries nothing else to trace it', () => {
    expect(() => planRecords(THIN_PACK)).not.toThrow();
    const aggregated = THIN_PACK.filter((scenario) => scenario.rule.type !== 'new_terms');
    expect(aggregated.every((scenario) => scenario.attributeBy)).toBe(true);
  });

  it('puts history events before the preview window and window events after it', () => {
    const windowStart = Date.UTC(2026, 10, 1);
    for (const entry of planRecords(THIN_PACK).filter((record) => record.scenario.history)) {
      const times = entry.events.map((event) => Date.parse(String(event['@timestamp'])));
      expect(times[0]).toBeLessThan(windowStart);
      expect(times.slice(1).every((time) => time >= windowStart)).toBe(true);
    }
  });

  it('emits at least the rule threshold of events for a burst that must reach it', () => {
    const entry = planRecords(THIN_PACK).find(
      (record) => record.key === 'okta-password-reset-burst-attack#0'
    );
    expect(entry?.events.length).toBe(14);
    const last = Date.parse(String(entry?.events[13]['@timestamp']));
    expect(last - Date.parse(entry?.timestamp ?? '')).toBeLessThan(420 * 1000);
  });

  it('numbers templated burst values so each event differs', () => {
    const entry = planRecords(THIN_PACK).find(
      (record) => record.key === 'aws-assume-role-policy-failures-attack#0'
    );
    const parameters = new Set(
      entry?.events.map(
        (event) =>
          (event.aws as { cloudtrail: { request_parameters: string } }).cloudtrail
            .request_parameters
      )
    );
    expect(parameters.size).toBe(40);
  });

  it('keeps every burst inside the lookback of the real rule, so the pinned rule would alert on it', () => {
    const bursts = THIN_PACK.filter((scenario) => scenario.burst);
    expect(bursts.length).toBeGreaterThan(0);
    for (const scenario of bursts) {
      expect(scenario.burstLimits).toBeDefined();
      expect(scenario.burst?.count).toBeGreaterThanOrEqual(
        scenario.burstLimits?.minCount ?? Infinity
      );
      expect(scenario.burst?.spreadSeconds).toBeLessThanOrEqual(
        scenario.burstLimits?.maxSpreadSeconds ?? 0
      );
    }
  });
});
