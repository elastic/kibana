/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Frequency } from '@kbn/rrule';
import { adHocRunStatus, backfillInitiator } from '../../../../common/constants';
import type { RuleDomain } from '../../rule/types';
import type { ScheduleBackfillParam } from '../methods/schedule/types';
import { transformBackfillParamToAdHocRun } from './transform_backfill_param_to_ad_hoc_run';

function getMockData(overwrites: Record<string, unknown> = {}): ScheduleBackfillParam {
  return {
    ruleId: '1',
    ranges: [
      {
        start: '2023-11-16T08:00:00.000Z',
        end: '2023-11-16T20:00:00.000Z',
      },
    ],
    initiator: backfillInitiator.USER,
    runActions: true,
    ...overwrites,
  };
}

const MOCK_API_KEY = Buffer.from('123:abc').toString('base64');
function getMockRule(overwrites: Record<string, unknown> = {}): RuleDomain {
  return {
    id: '1',
    actions: [],
    alertTypeId: 'myType',
    apiKey: MOCK_API_KEY,
    apiKeyCreatedByUser: false,
    apiKeyOwner: 'user',
    consumer: 'myApp',
    createdAt: new Date('2019-02-12T21:01:22.479Z'),
    createdBy: 'user',
    enabled: true,
    executionStatus: {
      lastExecutionDate: new Date('2019-02-12T21:01:22.479Z'),
      status: 'pending',
    },
    muteAll: false,
    mutedInstanceIds: [],
    name: 'my rule name',
    notifyWhen: null,
    // @ts-expect-error
    params: {},
    revision: 0,
    schedule: { interval: '12h' },
    scheduledTaskId: 'task-123',
    snoozeSchedule: [],
    tags: ['foo'],
    throttle: null,
    updatedAt: new Date('2019-02-12T21:01:22.479Z'),
    updatedBy: 'user',
    ...overwrites,
  };
}

describe('transformBackfillParamToAdHocRun', () => {
  beforeAll(() => {
    jest.useFakeTimers().setSystemTime(new Date('2024-01-30T00:00:00.000Z'));
  });

  beforeEach(() => {
    jest.resetAllMocks();
  });

  test('should transform backfill param with start and end', () => {
    const { adHocRunSO, truncated } = transformBackfillParamToAdHocRun(
      getMockData(),
      getMockRule(),
      [],
      'default'
    );
    expect(truncated).toBe(false);
    expect(adHocRunSO).toEqual({
      apiKeyId: '123',
      apiKeyToUse: 'MTIzOmFiYw==',
      createdAt: '2024-01-30T00:00:00.000Z',
      duration: '12h',
      enabled: true,
      end: '2023-11-16T20:00:00.000Z',
      initiator: backfillInitiator.USER,
      initiatorId: undefined,
      rule: {
        name: 'my rule name',
        tags: ['foo'],
        alertTypeId: 'myType',
        actions: [],
        params: {},
        apiKeyOwner: 'user',
        apiKeyCreatedByUser: false,
        consumer: 'myApp',
        enabled: true,
        schedule: {
          interval: '12h',
        },
        createdBy: 'user',
        updatedBy: 'user',
        createdAt: '2019-02-12T21:01:22.479Z',
        updatedAt: '2019-02-12T21:01:22.479Z',
        revision: 0,
      },
      spaceId: 'default',
      start: '2023-11-16T08:00:00.000Z',
      status: adHocRunStatus.PENDING,
      schedule: [
        {
          runAt: '2023-11-16T20:00:00.000Z',
          interval: '12h',
          status: adHocRunStatus.PENDING,
        },
      ],
    });
  });

  test('should transform backfill param with rule actions', () => {
    const actions = [
      { uuid: '123abc', group: 'default', actionRef: 'action_0', actionTypeId: 'test', params: {} },
    ];
    const { adHocRunSO, truncated } = transformBackfillParamToAdHocRun(
      getMockData(),
      getMockRule(),
      actions,
      'default'
    );
    expect(truncated).toBe(false);
    expect(adHocRunSO).toEqual({
      apiKeyId: '123',
      apiKeyToUse: 'MTIzOmFiYw==',
      createdAt: '2024-01-30T00:00:00.000Z',
      duration: '12h',
      enabled: true,
      initiator: backfillInitiator.USER,
      initiatorId: undefined,
      // injects end parameter
      end: '2023-11-16T20:00:00.000Z',
      rule: {
        name: 'my rule name',
        tags: ['foo'],
        alertTypeId: 'myType',
        actions,
        params: {},
        apiKeyOwner: 'user',
        apiKeyCreatedByUser: false,
        consumer: 'myApp',
        enabled: true,
        schedule: {
          interval: '12h',
        },
        createdBy: 'user',
        updatedBy: 'user',
        createdAt: '2019-02-12T21:01:22.479Z',
        updatedAt: '2019-02-12T21:01:22.479Z',
        revision: 0,
      },
      spaceId: 'default',
      start: '2023-11-16T08:00:00.000Z',
      status: adHocRunStatus.PENDING,
      schedule: [
        {
          runAt: '2023-11-16T20:00:00.000Z',
          interval: '12h',
          status: adHocRunStatus.PENDING,
        },
      ],
    });
  });

  test('should snapshot the UIAM api key when the rule has one', () => {
    const { adHocRunSO } = transformBackfillParamToAdHocRun(
      getMockData(),
      getMockRule({ uiamApiKey: 'uiamApiKeyValue' }),
      [],
      'default'
    );
    expect(adHocRunSO).toEqual(
      expect.objectContaining({
        apiKeyToUse: 'MTIzOmFiYw==',
        uiamApiKey: 'uiamApiKeyValue',
      })
    );
  });

  test('should not set a UIAM api key when the rule has none', () => {
    const { adHocRunSO } = transformBackfillParamToAdHocRun(
      getMockData(),
      getMockRule(),
      [],
      'default'
    );
    expect(adHocRunSO).not.toHaveProperty('uiamApiKey');
  });

  test('should snapshot the externality verdict alongside the UIAM api key', () => {
    // Without it the backfill run presents a user-created (external) Cloud key with the UIAM
    // shared secret attached, which UIAM rejects.
    const { adHocRunSO } = transformBackfillParamToAdHocRun(
      getMockData(),
      getMockRule({ uiamApiKey: 'essu_user_created_key', uiamApiKeyExternal: true }),
      [],
      'default'
    );
    expect(adHocRunSO).toEqual(
      expect.objectContaining({
        uiamApiKey: 'essu_user_created_key',
        uiamApiKeyExternal: true,
      })
    );
  });

  test('should represent a missing ES api key with empty strings for a rule holding only a raw user-created Cloud key', () => {
    // Rules created with a raw `essu_` credential have `apiKey: null` — the backfill must not
    // throw on the missing ES key and must still snapshot the UIAM key and its verdict.
    const { adHocRunSO } = transformBackfillParamToAdHocRun(
      getMockData(),
      getMockRule({
        apiKey: null,
        apiKeyCreatedByUser: true,
        uiamApiKey: 'essu_user_created_key',
        uiamApiKeyExternal: true,
      }),
      [],
      'default'
    );
    expect(adHocRunSO).toEqual(
      expect.objectContaining({
        apiKeyId: '',
        apiKeyToUse: '',
        uiamApiKey: 'essu_user_created_key',
        uiamApiKeyExternal: true,
      })
    );
  });

  test('should snapshot the UIAM api key id so the invalidation task can see the key is in use', () => {
    const { adHocRunSO } = transformBackfillParamToAdHocRun(
      getMockData(),
      getMockRule({ uiamApiKey: Buffer.from('uiam-key-id:essu_secret').toString('base64') }),
      [],
      'default'
    );
    expect(adHocRunSO).toEqual(expect.objectContaining({ uiamApiKeyId: 'uiam-key-id' }));
  });

  test('should not set a UIAM api key id for a raw user-created Cloud key, which carries none', () => {
    const { adHocRunSO } = transformBackfillParamToAdHocRun(
      getMockData(),
      getMockRule({ uiamApiKey: 'essu_user_created_key', uiamApiKeyExternal: true }),
      [],
      'default'
    );
    expect(adHocRunSO).not.toHaveProperty('uiamApiKeyId');
  });

  test('should not set the externality verdict for a framework-granted UIAM api key', () => {
    const { adHocRunSO } = transformBackfillParamToAdHocRun(
      getMockData(),
      getMockRule({ uiamApiKey: 'uiamApiKeyValue' }),
      [],
      'default'
    );
    expect(adHocRunSO).not.toHaveProperty('uiamApiKeyExternal');
  });

  test('should omit rule actions when runActions=false', () => {
    const actions = [
      { uuid: '123abc', group: 'default', actionRef: 'action_0', actionTypeId: 'test', params: {} },
    ];
    const { adHocRunSO, truncated } = transformBackfillParamToAdHocRun(
      getMockData({ runActions: false }),
      getMockRule(),
      actions,
      'default'
    );
    expect(truncated).toBe(false);
    expect(adHocRunSO).toEqual({
      apiKeyId: '123',
      apiKeyToUse: 'MTIzOmFiYw==',
      createdAt: '2024-01-30T00:00:00.000Z',
      duration: '12h',
      enabled: true,
      initiator: backfillInitiator.USER,
      initiatorId: undefined,
      // injects end parameter
      end: '2023-11-16T20:00:00.000Z',
      rule: {
        name: 'my rule name',
        tags: ['foo'],
        alertTypeId: 'myType',
        actions: [],
        params: {},
        apiKeyOwner: 'user',
        apiKeyCreatedByUser: false,
        consumer: 'myApp',
        enabled: true,
        schedule: {
          interval: '12h',
        },
        createdBy: 'user',
        updatedBy: 'user',
        createdAt: '2019-02-12T21:01:22.479Z',
        updatedAt: '2019-02-12T21:01:22.479Z',
        revision: 0,
      },
      spaceId: 'default',
      start: '2023-11-16T08:00:00.000Z',
      status: adHocRunStatus.PENDING,
      schedule: [
        {
          runAt: '2023-11-16T20:00:00.000Z',
          interval: '12h',
          status: adHocRunStatus.PENDING,
        },
      ],
    });
  });

  test('should split the range at the occurrences of an rrule schedule', () => {
    const rrule = { freq: Frequency.DAILY, interval: 1, tzid: 'UTC' };
    const { adHocRunSO, truncated } = transformBackfillParamToAdHocRun(
      getMockData(),
      // Without a dtstart, the occurrences follow the next run of the rule, every day at 14:00
      getMockRule({ schedule: { rrule }, nextRun: new Date('2023-11-20T14:00:00.000Z') }),
      [],
      'default'
    );

    expect(truncated).toBe(false);
    expect(adHocRunSO.rule.schedule).toEqual({ rrule });
    expect(adHocRunSO.duration).toBe('6h');
    expect(adHocRunSO.start).toBe('2023-11-16T08:00:00.000Z');
    expect(adHocRunSO.end).toBe('2023-11-16T20:00:00.000Z');
    expect(adHocRunSO.schedule).toEqual([
      { runAt: '2023-11-16T14:00:00.000Z', interval: '6h', status: adHocRunStatus.PENDING },
      { runAt: '2023-11-16T20:00:00.000Z', interval: '6h', status: adHocRunStatus.PENDING },
    ]);
  });
});
