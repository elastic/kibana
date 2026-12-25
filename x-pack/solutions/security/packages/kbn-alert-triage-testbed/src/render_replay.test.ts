/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { REPLAY_RULES } from './packs/replay_rules';
import {
  assertNotTruncated,
  assertOriginalsAttributed,
  blockTimesOf,
  cloneScript,
  ORIGINAL_HOST,
  pickAlerts,
  REPLAY_VARIANTS,
} from './render_replay';

const alert = (time: string, id: string) => ({
  time,
  source: { 'kibana.alert.original_time': time, 'kibana.alert.rule.name': 'r', 'process.name': id },
});

describe('REPLAY_VARIANTS', () => {
  it('gives each clone its own host, none equal to the original, so alerts can be told apart', () => {
    const hosts = REPLAY_VARIANTS.map((variant) => variant.host);
    expect(new Set(hosts).size).toBe(hosts.length);
    expect(hosts).not.toContain(ORIGINAL_HOST);
  });

  it('uses three different twin kinds, each declaring what it changed', () => {
    expect(new Set(REPLAY_VARIANTS.map((variant) => variant.kind)).size).toBe(3);
    expect(
      REPLAY_VARIANTS.every((variant) => variant.changedIndicators.includes('host.name'))
    ).toBe(true);
  });
});

describe('cloneScript', () => {
  it('makes the clone id unique per variant, or the reindex collides with the original', () => {
    expect(cloneScript(REPLAY_VARIANTS[0])).toContain("ctx._id + '-' + params.variant");
  });

  it('moves the clone to its host and agent, and sets the user only for variants that change it', () => {
    const admin = cloneScript(REPLAY_VARIANTS[0]);
    expect(admin).toContain(REPLAY_VARIANTS[0].host);
    expect(admin).toContain("put('name', 'it-admin-svc')");
    const signed = REPLAY_VARIANTS.find((variant) => variant.name === 'signed');
    expect(cloneScript(signed ?? REPLAY_VARIANTS[1])).not.toContain('user.put');
  });
});

describe('pickAlerts', () => {
  it('keeps the first and the last alert of a scenario, in event time', () => {
    const picked = pickAlerts([
      alert('2026-12-15T10:05:00.000Z', 'b'),
      alert('2026-12-15T10:00:00.000Z', 'a'),
      alert('2026-12-15T10:10:00.000Z', 'd'),
      alert('2026-12-15T10:07:00.000Z', 'c'),
    ]);
    expect(picked.map((entry) => entry.time)).toEqual([
      '2026-12-15T10:00:00.000Z',
      '2026-12-15T10:10:00.000Z',
    ]);
  });

  it('does not return two copies of the same alert, so a record is never duplicated', () => {
    const same = alert('2026-12-15T10:00:00.000Z', 'a');
    expect(pickAlerts([same, same, same])).toHaveLength(1);
  });

  it('gives the same pick whatever order the stack returned the alerts in', () => {
    const alerts = ['a', 'b', 'c', 'd'].map((id, index) =>
      alert(`2026-12-15T10:0${index}:00.000Z`, id)
    );
    expect(pickAlerts([...alerts].reverse())).toEqual(pickAlerts(alerts));
  });
});

describe('blockTimesOf', () => {
  const block = (groupId: string, time: string) => ({
    'kibana.alert.building_block_type': 'default',
    'kibana.alert.group.id': groupId,
    'kibana.alert.original_time': time,
  });

  it('gives a sequence the latest event time of its building blocks, never the run time', () => {
    const times = blockTimesOf([
      block('g1', '2026-12-15T09:31:52.632Z'),
      block('g1', '2026-12-15T09:40:00.000Z'),
      block('g1', '2026-12-15T09:35:00.000Z'),
      {
        'kibana.alert.group.id': 'g1',
        'kibana.alert.original_time': '2026-12-16T11:19:06.550Z',
      },
    ]);
    expect(times.get('g1')).toBe('2026-12-15T09:40:00.000Z');
  });

  it('keeps sequences apart by group id', () => {
    const times = blockTimesOf([
      block('g1', '2026-12-15T09:00:00.000Z'),
      block('g2', '2026-12-15T10:00:00.000Z'),
    ]);
    expect([times.get('g1'), times.get('g2')]).toEqual([
      '2026-12-15T09:00:00.000Z',
      '2026-12-15T10:00:00.000Z',
    ]);
  });
});

describe('REPLAY_RULES', () => {
  it('pins each rule once, with an endpoint kind', () => {
    expect(new Set(REPLAY_RULES.map((rule) => rule.ruleId)).size).toBe(REPLAY_RULES.length);
    expect(new Set(REPLAY_RULES.map((rule) => rule.kind))).toEqual(
      new Set(['process', 'file', 'registry'])
    );
  });
});

describe('assertNotTruncated', () => {
  it('passes when every preview alert was read', () => {
    expect(() =>
      assertNotTruncated({ hits: { total: { value: 2 }, hits: [{}, {}] } }, 'rule-a')
    ).not.toThrow();
  });

  it('fails when the search returned fewer alerts than the rule produced, instead of dropping scenarios silently', () => {
    expect(() =>
      assertNotTruncated(
        { hits: { total: { value: 10001 }, hits: new Array(10000).fill({}) } },
        'rule-a'
      )
    ).toThrow('rule rule-a produced 10001 preview alerts but only 10000 could be read');
  });
});

describe('assertOriginalsAttributed', () => {
  const original = (extra: Record<string, unknown> = {}) => ({
    'host.name': ORIGINAL_HOST,
    ...extra,
  });

  it('passes when an original alert carries its episode token', () => {
    expect(() =>
      assertOriginalsAttributed([original({ 'labels.episode_token': 'ep1' })], 'rule-a')
    ).not.toThrow();
  });

  it('passes when the rule did not fire on any original, which is reported elsewhere as no attack', () => {
    expect(() =>
      assertOriginalsAttributed([{ 'host.name': REPLAY_VARIANTS[0].host }], 'rule-a')
    ).not.toThrow();
  });

  it('fails when originals fired but none can be attributed, instead of returning an empty corpus', () => {
    expect(() =>
      assertOriginalsAttributed(
        [original(), { 'host.name': REPLAY_VARIANTS[0].host, 'labels.episode_token': 'ep1' }],
        'rule-a'
      )
    ).toThrow(
      'rule rule-a fired on 1 original episode alerts but none carries labels.episode_token'
    );
  });

  it('ignores building blocks, which carry no episode of their own', () => {
    expect(() =>
      assertOriginalsAttributed(
        [original({ 'kibana.alert.building_block_type': 'default' })],
        'rule-a'
      )
    ).not.toThrow();
  });
});
