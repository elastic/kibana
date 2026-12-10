/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { API, commandCalls, parse, replies, run } from './test_helpers';

describe('addAccessRule', () => {
  it('sends every given field, a rule number as a JSON number and the track type', async () => {
    const rule = { uid: 'r-1', name: 'soar-rule', type: 'access-rule', enabled: false };
    replies(rule);
    await expect(
      run('addAccessRule', {
        layer: 'Network',
        name: 'soar-rule',
        position: '3',
        source: ['soar-block'],
        destination: ['Any'],
        service: ['https'],
        action: 'Drop',
        enabled: false,
        trackType: 'Log',
        comments: 'SOC',
      })
    ).resolves.toEqual(rule);
    expect(commandCalls()).toEqual([
      [
        `${API}/add-access-rule`,
        {
          layer: 'Network',
          name: 'soar-rule',
          position: 3,
          source: ['soar-block'],
          destination: ['Any'],
          service: ['https'],
          action: 'Drop',
          enabled: false,
          track: { type: 'Log' },
          comments: 'SOC',
        },
      ],
    ]);
  });

  it('sends top as a string and leaves out what is not given', async () => {
    replies({});
    await run('addAccessRule', { layer: 'Network', name: 'r', position: ' top ' });
    expect(commandCalls()[0][1]).toEqual({ layer: 'Network', name: 'r', position: 'top' });
  });

  it.each(['middle', '0', '-1', '1.5', ''])('rejects position %j', (position) => {
    const result = parse('addAccessRule', { layer: 'Network', name: 'r', position });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].message).toBe('position must be top, bottom or a rule number');
  });

  it.each(['Accept', 'Drop', 'Ask', 'Inform', 'Reject', 'User Auth', 'Client Auth', 'Apply Layer'])(
    'accepts action %s',
    (action) => {
      expect(
        parse('addAccessRule', { layer: 'L', name: 'r', position: 'bottom', action }).success
      ).toBe(true);
    }
  );

  it('rejects an action outside the list and a missing layer', () => {
    expect(
      parse('addAccessRule', { layer: 'L', name: 'r', position: 'top', action: 'drop' }).success
    ).toBe(false);
    expect(parse('addAccessRule', { name: 'r', position: 'top' }).success).toBe(false);
  });
});

describe('setAccessRule', () => {
  it('disables a rule and renames it', async () => {
    replies({ uid: 'r-1', name: 'new', enabled: false });
    await run('setAccessRule', { layer: 'Network', name: 'old', enabled: false, newName: 'new' });
    expect(commandCalls()).toEqual([
      [
        `${API}/set-access-rule`,
        { layer: 'Network', name: 'old', enabled: false, 'new-name': 'new' },
      ],
    ]);
  });

  it('sends enabled true and a new action', async () => {
    replies({});
    await run('setAccessRule', { layer: 'Network', name: 'r', enabled: true, action: 'Accept' });
    expect(commandCalls()[0][1]).toEqual({
      layer: 'Network',
      name: 'r',
      enabled: true,
      action: 'Accept',
    });
  });

  it('rejects a call that changes nothing', () => {
    expect(parse('setAccessRule', { layer: 'Network', name: 'r' }).error?.issues[0].message).toBe(
      'Give at least one of enabled, action, newName or comments'
    );
  });
});

describe('deleteAccessRule', () => {
  it('deletes by layer and name', async () => {
    replies({ message: 'OK' });
    await expect(run('deleteAccessRule', { layer: 'Network', name: 'r' })).resolves.toEqual({
      message: 'OK',
    });
    expect(commandCalls()).toEqual([
      [`${API}/delete-access-rule`, { layer: 'Network', name: 'r' }],
    ]);
  });

  it('rejects a blank name', () => {
    expect(parse('deleteAccessRule', { layer: 'Network', name: ' ' }).success).toBe(false);
  });
});

describe('showAccessRulebase', () => {
  it('reads one page with the defaults', async () => {
    const page = { from: 1, to: 2, total: 2, rulebase: [{ name: 's', rulebase: [{ name: 'r' }] }] };
    replies(page);
    await expect(run('showAccessRulebase', { name: 'Network' })).resolves.toEqual(page);
    expect(commandCalls()).toEqual([
      [
        `${API}/show-access-rulebase`,
        { name: 'Network', limit: 50, offset: 0, 'details-level': 'standard' },
      ],
    ]);
  });

  it('sends package, filter and the page inputs', async () => {
    replies({});
    await run('showAccessRulebase', {
      name: 'Network',
      package: 'Standard',
      filter: 'soar-rule',
      limit: 500,
      offset: 1000000,
      detailsLevel: 'uid',
    });
    expect(commandCalls()[0][1]).toEqual({
      name: 'Network',
      package: 'Standard',
      filter: 'soar-rule',
      limit: 500,
      offset: 1000000,
      'details-level': 'uid',
    });
  });

  it.each([
    { name: 'Network', limit: 0 },
    { name: 'Network', limit: 501 },
    { name: 'Network', offset: -1 },
    { name: 'Network', offset: 1000001 },
    { name: 'Network', detailsLevel: 'all' },
  ])('rejects %j', (input) => {
    expect(parse('showAccessRulebase', input).success).toBe(false);
  });
});
