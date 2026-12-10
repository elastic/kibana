/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { API, commandCalls, parse, replies, run } from './test_helpers';

describe.each([
  ['publishSession', 'publish'],
  ['discardSession', 'discard'],
])('%s', (action, command) => {
  it('acts on the connector session when uid is omitted', async () => {
    replies({ 'task-id': 't-1' });
    await expect(run(action, {})).resolves.toEqual({ 'task-id': 't-1' });
    expect(commandCalls()).toEqual([[`${API}/${command}`, {}]]);
  });

  it('acts on another session when uid is given', async () => {
    replies({});
    await run(action, { uid: 's-2' });
    expect(commandCalls()[0][1]).toEqual({ uid: 's-2' });
  });
});

describe('discardSession', () => {
  it('returns the number of discarded changes, 0 for an empty session', async () => {
    const reply = { message: 'OK', 'number-of-discarded-changes': 0 };
    replies(reply);
    await expect(run('discardSession', {})).resolves.toEqual(reply);
  });
});

describe('installPolicy', () => {
  it('sends the package, the targets and every flag that is given', async () => {
    replies({ 'task-id': 't-9' });
    await expect(
      run('installPolicy', {
        policyPackage: 'Standard',
        targets: ['gw-1', 'gw-2'],
        access: true,
        threatPrevention: false,
        installOnAllClusterMembersOrFail: false,
        prepareOnly: true,
      })
    ).resolves.toEqual({ 'task-id': 't-9' });
    expect(commandCalls()).toEqual([
      [
        `${API}/install-policy`,
        {
          'policy-package': 'Standard',
          targets: ['gw-1', 'gw-2'],
          access: true,
          'threat-prevention': false,
          'install-on-all-cluster-members-or-fail': false,
          'prepare-only': true,
        },
      ],
    ]);
  });

  it('leaves the flags out when they are not given', async () => {
    replies({});
    await run('installPolicy', { policyPackage: 'Standard', targets: ['gw-1'] });
    expect(commandCalls()[0][1]).toEqual({ 'policy-package': 'Standard', targets: ['gw-1'] });
  });

  it.each([
    { policyPackage: 'Standard' },
    { policyPackage: 'Standard', targets: [] },
    { policyPackage: 'Standard', targets: [' '] },
  ])('rejects %j without a named gateway', (input) => {
    expect(parse('installPolicy', input).success).toBe(false);
  });
});

describe('verifyPolicy', () => {
  it('verifies a package and returns the task id', async () => {
    replies({ 'task-id': 't-3' });
    await expect(run('verifyPolicy', { policyPackage: 'Standard' })).resolves.toEqual({
      'task-id': 't-3',
    });
    expect(commandCalls()).toEqual([[`${API}/verify-policy`, { 'policy-package': 'Standard' }]]);
  });
});

describe('showTask', () => {
  it('reads a task with the details level', async () => {
    const reply = {
      tasks: [{ 'task-id': 't-1', status: 'succeeded', 'progress-percentage': 100 }],
    };
    replies(reply);
    await expect(run('showTask', { taskId: 't-1', detailsLevel: 'full' })).resolves.toEqual(reply);
    expect(commandCalls()).toEqual([
      [`${API}/show-task`, { 'task-id': 't-1', 'details-level': 'full' }],
    ]);
  });

  it('rejects a blank task id', () => {
    expect(parse('showTask', { taskId: '  ' }).success).toBe(false);
  });
});

describe('listGateways', () => {
  it('reads one page with the defaults', async () => {
    const page = { from: 1, to: 1, total: 1, objects: [{ name: 'gw-1', type: 'simple-gateway' }] };
    replies(page);
    await expect(run('listGateways', {})).resolves.toEqual(page);
    expect(commandCalls()).toEqual([
      [`${API}/show-gateways-and-servers`, { limit: 50, offset: 0, 'details-level': 'standard' }],
    ]);
  });

  it('accepts limit 1 and 500 and rejects 501', () => {
    expect(parse('listGateways', { limit: 1 }).success).toBe(true);
    expect(parse('listGateways', { limit: 500 }).success).toBe(true);
    expect(parse('listGateways', { limit: 501 }).success).toBe(false);
  });
});
