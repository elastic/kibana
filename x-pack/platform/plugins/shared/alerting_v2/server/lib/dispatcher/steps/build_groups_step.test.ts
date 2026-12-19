/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BuildGroupsStep, buildActionGroups } from './build_groups_step';
import { RuleCatalog } from '../state';
import {
  createActionPolicy,
  createAlert,
  createDispatcherPipelineState,
  createMatchedPair,
  createRule,
  createStepLogger,
} from '../fixtures/test_utils';

const logger = createStepLogger();

describe('BuildGroupsStep', () => {
  const step = new BuildGroupsStep();

  it('returns action groups from matched pairs', async () => {
    const alert = createAlert({ rule_id: 'r1', group_hash: 'h1', alert_id: 'e1' });
    const state = createDispatcherPipelineState({
      matched: [
        createMatchedPair({
          alert,
          policy: createActionPolicy({
            id: 'p1',
            destinations: [{ type: 'workflow', id: 'w1' }],
          }),
        }),
      ],
      rules: new Map([['r1', createRule({ id: 'r1', name: 'CPU spike' })]]),
    });

    const result = await step.execute(state, logger);

    expect(result).toEqual({
      type: 'continue',
      data: {
        groups: [
          {
            id: expect.any(String),
            spaceId: 'default',
            policyId: 'p1',
            destinations: [{ type: 'workflow', id: 'w1' }],
            groupKey: { groupHash: 'h1', alertId: 'e1' },
            alerts: [alert],
            rules: { r1: { name: 'CPU spike', grouping_fields: [] } },
          },
        ],
      },
    });
  });

  it('returns empty groups when no matched pairs', async () => {
    const state = createDispatcherPipelineState({ matched: [] });

    const result = await step.execute(state, logger);

    expect(result.type).toBe('continue');
    if (result.type !== 'continue') return;
    expect(result.data?.groups).toHaveLength(0);
  });
});

describe('buildActionGroups', () => {
  it('assigns deterministic group IDs', () => {
    const buildPair = () =>
      createMatchedPair({
        alert: createAlert({ rule_id: 'r1', group_hash: 'h1', alert_id: 'e1' }),
        policy: createActionPolicy({
          id: 'p1',
          destinations: [{ type: 'workflow', id: 'w1' }],
        }),
      });

    const groups1 = buildActionGroups([buildPair()]);
    const groups2 = buildActionGroups([buildPair()]);

    expect(groups1[0].id).toBe(groups2[0].id);
  });

  // Captured with object-hash 3.0.0. Notification history uses these IDs, so they must not change.
  it.each([
    ['per_alert', { mode: 'per_alert' as const }, {}, '596b08ce4a60ea1e1be80abd61fa738285b64c6b'],
    ['all', { mode: 'all' as const }, {}, '90b734c197fbb48994e3476da2f1badc82a18ecd'],
    [
      'per_field',
      { mode: 'per_field' as const, fields: ['data.host.name', 'data.region'] },
      { host: { name: 'host-a' } },
      'b1d1d9cd6e522a36a12debb9630705abdd761225',
    ],
  ])('keeps existing %s group IDs', (_, grouping, data, expectedId) => {
    const [group] = buildActionGroups([
      createMatchedPair({
        alert: createAlert({ rule_id: 'r1', group_hash: 'h1', alert_id: 'e1', data }),
        policy: createActionPolicy({ id: 'p1', grouping }),
      }),
    ]);

    expect(group.id).toBe(expectedId);
  });

  it('treats inherited fields as missing without dropping real fields with the same name', () => {
    const policy = createActionPolicy({
      grouping: { mode: 'per_field', fields: ['data.toString', 'data.constructor', 'data.region'] },
    });
    const groups = buildActionGroups([
      createMatchedPair({ alert: createAlert({ data: { region: 'west' } }), policy }),
      createMatchedPair({
        alert: createAlert({ data: { toString: 'label', constructor: 'type', region: 'west' } }),
        policy,
      }),
    ]);

    expect(groups.map(({ groupKey }) => groupKey)).toEqual([
      { 'data.toString': null, 'data.constructor': null, 'data.region': 'west' },
      { 'data.toString': 'label', 'data.constructor': 'type', 'data.region': 'west' },
    ]);
  });

  it('groups alerts by a single data field', () => {
    const policy = createActionPolicy({
      id: 'p1',
      grouping: { mode: 'per_field' as const, fields: ['data.host.name'] },
      destinations: [{ type: 'workflow', id: 'w1' }],
    });
    const matched = [
      createMatchedPair({
        alert: createAlert({
          rule_id: 'r1',
          alert_id: 'e1',
          data: { host: { name: 'server-1' } },
        }),
        policy,
      }),
      createMatchedPair({
        alert: createAlert({
          rule_id: 'r1',
          alert_id: 'e2',
          data: { host: { name: 'server-1' } },
        }),
        policy,
      }),
    ];

    const groups = buildActionGroups(matched);

    expect(groups).toHaveLength(1);
    expect(groups[0].alerts).toHaveLength(2);
    expect(groups[0].groupKey).toEqual({ 'data.host.name': 'server-1' });
  });

  it('creates separate groups for different field values', () => {
    const policy = createActionPolicy({
      id: 'p1',
      grouping: { mode: 'per_field' as const, fields: ['data.host.name'] },
      destinations: [{ type: 'workflow', id: 'w1' }],
    });
    const matched = [
      createMatchedPair({
        alert: createAlert({
          rule_id: 'r1',
          alert_id: 'e1',
          data: { host: { name: 'server-1' } },
        }),
        policy,
      }),
      createMatchedPair({
        alert: createAlert({
          rule_id: 'r1',
          alert_id: 'e2',
          data: { host: { name: 'server-2' } },
        }),
        policy,
      }),
    ];

    const groups = buildActionGroups(matched);

    expect(groups).toHaveLength(2);
    expect(groups[0].groupKey).toEqual({ 'data.host.name': 'server-1' });
    expect(groups[1].groupKey).toEqual({ 'data.host.name': 'server-2' });
  });

  it('groups alerts by multiple data fields', () => {
    const policy = createActionPolicy({
      id: 'p1',
      grouping: { mode: 'per_field' as const, fields: ['data.host.name', 'data.env'] },
      destinations: [{ type: 'workflow', id: 'w1' }],
    });
    const matched = [
      createMatchedPair({
        alert: createAlert({
          rule_id: 'r1',
          alert_id: 'e1',
          data: { host: { name: 'server-1' }, env: 'prod' },
        }),
        policy,
      }),
      createMatchedPair({
        alert: createAlert({
          rule_id: 'r1',
          alert_id: 'e2',
          data: { host: { name: 'server-1' }, env: 'prod' },
        }),
        policy,
      }),
      createMatchedPair({
        alert: createAlert({
          rule_id: 'r1',
          alert_id: 'e3',
          data: { host: { name: 'server-1' }, env: 'staging' },
        }),
        policy,
      }),
    ];

    const groups = buildActionGroups(matched);

    expect(groups).toHaveLength(2);
    const prodGroup = groups.find((g) => g.groupKey['data.env'] === 'prod')!;
    const stagingGroup = groups.find((g) => g.groupKey['data.env'] === 'staging')!;
    expect(prodGroup.alerts).toHaveLength(2);
    expect(stagingGroup.alerts).toHaveLength(1);
  });

  it('defaults missing data fields to null', () => {
    const policy = createActionPolicy({
      id: 'p1',
      grouping: { mode: 'per_field' as const, fields: ['data.host.name', 'data.env'] },
      destinations: [{ type: 'workflow', id: 'w1' }],
    });
    const matched = [
      createMatchedPair({
        alert: createAlert({
          rule_id: 'r1',
          alert_id: 'e1',
          data: { host: { name: 'server-1' } },
        }),
        policy,
      }),
      createMatchedPair({
        alert: createAlert({
          rule_id: 'r1',
          alert_id: 'e2',
          data: {},
        }),
        policy,
      }),
    ];

    const groups = buildActionGroups(matched);

    const groupWithHost = groups.find((g) => g.groupKey['data.host.name'] === 'server-1')!;
    expect(groupWithHost.groupKey).toEqual({ 'data.host.name': 'server-1', 'data.env': null });

    const groupWithoutHost = groups.find((g) => g.groupKey['data.host.name'] === null)!;
    expect(groupWithoutHost.groupKey).toEqual({ 'data.host.name': null, 'data.env': null });
  });

  it('merges alerts from different rules into one group in all mode', () => {
    const policy = createActionPolicy({
      id: 'p1',
      grouping: { mode: 'all' },
      destinations: [{ type: 'workflow', id: 'w1' }],
    });
    const matched = [
      createMatchedPair({
        alert: createAlert({ rule_id: 'r1', alert_id: 'e1' }),
        policy,
      }),
      createMatchedPair({
        alert: createAlert({ rule_id: 'r2', alert_id: 'e2' }),
        policy,
      }),
    ];

    const groups = buildActionGroups(matched);

    expect(groups).toHaveLength(1);
    expect(groups[0].groupKey).toEqual({});
    expect(groups[0].alerts).toHaveLength(2);
    expect(groups[0].alerts[0].rule_id).toBe('r1');
    expect(groups[0].alerts[1].rule_id).toBe('r2');
  });

  it('populates rules map from state.rules for alerts in the group', () => {
    const policy = createActionPolicy({ id: 'p1', grouping: { mode: 'all' } });
    const rules = new Map([
      ['r1', createRule({ id: 'r1', name: 'CPU spike' })],
      [
        'r2',
        createRule({ id: 'r2', name: 'Cert expiry', groupingFields: ['host.name', 'cert.cn'] }),
      ],
    ]);
    const matched = [
      createMatchedPair({
        alert: createAlert({ rule_id: 'r1', alert_id: 'e1' }),
        policy,
      }),
      createMatchedPair({
        alert: createAlert({ rule_id: 'r2', alert_id: 'e2' }),
        policy,
      }),
    ];

    const groups = buildActionGroups(matched, RuleCatalog.of(rules));

    expect(groups[0].rules).toEqual({
      r1: { name: 'CPU spike', grouping_fields: [] },
      r2: { name: 'Cert expiry', grouping_fields: ['host.name', 'cert.cn'] },
    });
  });

  it('omits rules not present in state.rules', () => {
    const policy = createActionPolicy({ id: 'p1' });
    const rules = new Map([['r1', createRule({ id: 'r1', name: 'CPU spike' })]]);
    const matched = [
      createMatchedPair({
        alert: createAlert({ rule_id: 'r1', alert_id: 'e1' }),
        policy,
      }),
      createMatchedPair({
        alert: createAlert({ rule_id: 'r-missing', alert_id: 'e2' }),
        policy,
      }),
    ];

    const groups = buildActionGroups(matched, RuleCatalog.of(rules));

    expect(groups[0].rules).toEqual({ r1: { name: 'CPU spike', grouping_fields: [] } });
    expect(groups[1].rules).toEqual({});
  });

  it('returns empty rules map when state.rules is undefined', () => {
    const policy = createActionPolicy({ id: 'p1' });
    const matched = [
      createMatchedPair({
        alert: createAlert({ rule_id: 'r1', alert_id: 'e1' }),
        policy,
      }),
    ];

    const groups = buildActionGroups(matched);

    expect(groups[0].rules).toEqual({});
  });

  it('creates one group per alert for explicit per_alert mode', () => {
    const policy = createActionPolicy({
      id: 'p1',
      grouping: { mode: 'per_alert' },
      destinations: [{ type: 'workflow', id: 'w1' }],
    });
    const matched = [
      createMatchedPair({
        alert: createAlert({ rule_id: 'r1', group_hash: 'h1', alert_id: 'e1' }),
        policy,
      }),
      createMatchedPair({
        alert: createAlert({ rule_id: 'r1', group_hash: 'h1', alert_id: 'e2' }),
        policy,
      }),
    ];

    const groups = buildActionGroups(matched);

    expect(groups).toHaveLength(2);
    expect(groups.map(({ groupKey }) => groupKey)).toEqual([
      { groupHash: 'h1', alertId: 'e1' },
      { groupHash: 'h1', alertId: 'e2' },
    ]);
  });

  it('collapses alerts with the same group_hash and alert_id into one group for per_alert mode', () => {
    const policy = createActionPolicy({
      id: 'p1',
      grouping: { mode: 'per_alert' },
      destinations: [{ type: 'workflow', id: 'w1' }],
    });
    const matched = [
      createMatchedPair({
        alert: createAlert({ rule_id: 'r1', group_hash: 'h1', alert_id: 'e1' }),
        policy,
      }),
      createMatchedPair({
        alert: createAlert({ rule_id: 'r1', group_hash: 'h1', alert_id: 'e1' }),
        policy,
      }),
    ];

    const groups = buildActionGroups(matched);

    expect(groups).toHaveLength(1);
    expect(groups[0].groupKey).toEqual({ groupHash: 'h1', alertId: 'e1' });
    expect(groups[0].alerts).toHaveLength(2);
  });

  it('external alert (null rule_id) groups successfully with no rule entry in group.rules', () => {
    const policy = createActionPolicy({ id: 'p1', spaceId: 'default' });
    const alert = createAlert({
      source: 'pagerduty',
      rule_id: null,
      space_id: 'default',
      alert_id: 'pd-ep-1',
      group_hash: 'pd-hash-1',
    });
    const matched = [createMatchedPair({ alert, policy })];
    const rules = new Map([['r1', createRule({ id: 'r1', name: 'CPU spike' })]]);

    const groups = buildActionGroups(matched, RuleCatalog.of(rules));

    expect(groups).toHaveLength(1);
    expect(groups[0].alerts).toHaveLength(1);
    expect(groups[0].alerts[0]).toBe(alert);
    expect(groups[0].rules).toEqual({});
  });
});
