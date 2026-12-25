/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CorpusRecord } from '@kbn/alert-triage-testbed';
import { historyCountsOf, historyLinesOf } from './history';
import type { HistorySetting } from './history';
import { buildDecisionRequest } from './decision_input';
import { buildPlan } from './plan';
import { attackRecord } from './test_helpers';

const records = (truth: CorpusRecord['truth'], count: number): CorpusRecord[] =>
  Array.from({ length: count }, (_, at) =>
    attackRecord({ id: `${truth}-${at}`, scenarioId: `s-${truth}-${at}`, truth })
  );

const recurringShare = (rows: CorpusRecord[], setting: HistorySetting): number =>
  rows.filter((row) => historyCountsOf(row, setting).sameUser > 0).length / rows.length;

describe('synthetic history', () => {
  const attacks = records('attack', 2000);
  const benign = records('benign', 2000);

  it('gives the same counts for the same alert every time', () => {
    expect(historyCountsOf(attacks[3], 'informative')).toEqual(
      historyCountsOf(attacks[3], 'informative')
    );
  });

  it('recurs for benign alerts far more often than for attacks when informative', () => {
    expect(recurringShare(benign, 'informative')).toBeGreaterThan(0.8);
    expect(recurringShare(attacks, 'informative')).toBeLessThan(0.15);
  });

  it('recurs at the same rate for both labels in the uninformative control', () => {
    const gap = recurringShare(benign, 'uninformative') - recurringShare(attacks, 'uninformative');
    expect(Math.abs(gap)).toBeLessThan(0.05);
  });

  it('never reports more same-IP or same-agent alerts than same-user alerts', () => {
    [...attacks, ...benign].forEach((row) => {
      const { sameUser, sameSourceIp, sameUserAgent } = historyCountsOf(row, 'partial');
      expect(sameSourceIp).toBeLessThanOrEqual(sameUser);
      expect(sameUserAgent).toBeLessThanOrEqual(sameUser);
    });
  });

  it('writes three history fields per alert', () => {
    expect(historyLinesOf(benign[0], 'informative').map(([field]) => field)).toEqual([
      'history.same_user_this_rule_30d',
      'history.same_source_ip_this_rule_30d',
      'history.same_user_agent_for_this_user_30d',
    ]);
  });
});

describe('history in the request and the plan', () => {
  const base = { fields: 'analysis', redact: false, context: 'name' } as const;
  const row = attackRecord({ alert: { 'user.name': 'u1' } });

  it('adds history lines only when a history setting is given', () => {
    expect(buildDecisionRequest([row], base).input).not.toContain('history.');
    expect(buildDecisionRequest([row], { ...base, history: 'informative' }).input).toContain(
      'history.same_user_this_rule_30d'
    );
  });

  it('gives each history setting its own variant key', () => {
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
      histories: ['informative', 'uninformative'],
    });
    expect(plan.variants.map((v) => v.variantKey)).toEqual([
      'decision|fields=analysis|context=name|redact=off|history=informative|batch=1',
      'decision|fields=analysis|context=name|redact=off|history=uninformative|batch=1',
    ]);
  });
});
