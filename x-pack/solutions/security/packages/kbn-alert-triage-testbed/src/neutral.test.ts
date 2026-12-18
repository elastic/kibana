/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { neutralFields } from './neutral';

const fields = {
  'user.name': 'priya.nair@corp.example.cloud',
  'aws.cloudtrail.user_identity.arn': 'arn:aws:iam::1:user/priya.nair@corp.example.cloud',
  'source.ip': '192.0.2.115',
  'related.ip': ['192.0.2.115'],
  'event.action': 'X',
};

describe('neutralFields', () => {
  it('replaces the actor and the address everywhere they appear, so no field keeps the old identity', () => {
    const out = neutralFields(fields, 'rule-1', 0, []);
    expect(JSON.stringify(out)).not.toContain('priya.nair');
    expect(JSON.stringify(out)).not.toContain('192.0.2.115');
    expect(out['user.name']).toMatch(/@corp\.example\.cloud$/);
    expect(out['aws.cloudtrail.user_identity.arn']).toContain(String(out['user.name']));
    expect(out['event.action']).toBe('X');
  });

  it('gives different records of one rule different actors and addresses, so a twin never equals its base', () => {
    const outs = Array.from({ length: 10 }, (_, slot) => neutralFields(fields, 'rule-1', slot, []));
    expect(new Set(outs.map((out) => out['user.name'])).size).toBe(10);
    expect(new Set(outs.map((out) => out['source.ip'])).size).toBe(10);
  });

  it('is the same on every call and differs between rules, so the choice is not tied to a profile', () => {
    expect(neutralFields(fields, 'rule-1', 3, [])).toEqual(neutralFields(fields, 'rule-1', 3, []));
    const a = new Set(
      Array.from({ length: 6 }, (_, i) => neutralFields(fields, `rule-${i}`, 0, [])['user.name'])
    );
    expect(a.size).toBeGreaterThan(1);
  });

  it('leaves alone a field that the rule constrains, so the rule still fires', () => {
    const out = neutralFields(fields, 'rule-1', 0, ['user.name', 'source.ip']);
    expect(out['user.name']).toBe(fields['user.name']);
    expect(out['source.ip']).toBe('192.0.2.115');
  });
});
