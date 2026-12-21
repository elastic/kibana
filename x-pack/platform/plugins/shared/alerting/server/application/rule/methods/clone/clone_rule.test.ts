/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { RULE_SAVED_OBJECT_TYPE } from '../../../../saved_objects';
import {
  getBeforeSetup,
  refuseConnector,
  setupRuleKeyConnectorAccess,
} from '../../../../rules_client/tests/lib';
import { API_KEY_PENDING_INVALIDATION_TYPE } from '../../../..';
import type { RuleDomain } from '../../types';
import { RulesClient } from '../../../../rules_client/rules_client';
import { getRulesClientMockParams } from '../../../../test_utils';
import { TaskStatus } from '@kbn/task-manager-plugin/server/task';
import { validateScheduleLimit } from '../get_schedule_frequency';

jest.mock('../get_schedule_frequency', () => ({
  validateScheduleLimit: jest.fn(),
}));

describe('clone', () => {
  const kibanaVersion = 'v8.2.0';
  const createAPIKeyMock = jest.fn();
  const isAuthenticationTypeApiKeyMock = jest.fn();
  const getAuthenticationApiKeyMock = jest.fn();

  const {
    rulesClientParams,
    taskManager,
    ruleTypeRegistry,
    unsecuredSavedObjectsClient,
    encryptedSavedObjects,
  } = getRulesClientMockParams({
    kibanaVersion,
    createAPIKey: createAPIKeyMock,
    isAuthenticationTypeAPIKey: isAuthenticationTypeApiKeyMock,
    getAuthenticationAPIKey: getAuthenticationApiKeyMock,
  });

  let rulesClient: RulesClient;

  beforeEach(() => {
    jest.clearAllMocks();
    (validateScheduleLimit as jest.Mock).mockResolvedValue(null);
    getBeforeSetup(rulesClientParams, taskManager, ruleTypeRegistry);
    rulesClient = new RulesClient(rulesClientParams);
  });

  describe('api keys', () => {
    it('does not copy api key fields from the source rule when cloning a disabled rule', async () => {
      const sourceApiKey = Buffer.from('source-id:source-secret').toString('base64');
      const sourceUiamApiKey = Buffer.from('uiam-id:uiam-secret').toString('base64');

      const disabledRule = {
        id: 'test-rule',
        type: RULE_SAVED_OBJECT_TYPE,
        attributes: {
          name: 'My rule',
          alertTypeId: '123',
          schedule: { interval: '10s' },
          params: { bar: true },
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          actions: [],
          enabled: false,
          executionStatus: {},
          apiKey: sourceApiKey,
          apiKeyOwner: 'user-a',
          apiKeyCreatedByUser: false,
          uiamApiKey: sourceUiamApiKey,
          uiamApiKeyExternal: true,
        },
        references: [],
      };

      encryptedSavedObjects.getDecryptedAsInternalUser.mockResolvedValue(disabledRule);
      unsecuredSavedObjectsClient.create.mockResolvedValue(disabledRule);

      await rulesClient.clone({
        id: disabledRule.id,
        newId: 'cloned-rule',
      });

      const createdAttributes = unsecuredSavedObjectsClient.create.mock.calls[0][1] as RuleDomain;
      expect(createdAttributes.apiKey).toBeNull();
      expect(createdAttributes.apiKeyOwner).toBeNull();
      expect(createdAttributes.apiKeyCreatedByUser).toBeNull();
      expect(createdAttributes.uiamApiKey).not.toBe(sourceUiamApiKey);
      expect(createdAttributes).not.toHaveProperty('uiamApiKeyExternal');
    });

    it('stamps createdByProfileUid and updatedByProfileUid from the current user', async () => {
      rulesClientParams.getProfileUid.mockResolvedValueOnce('u_profile_1');

      const disabledRule = {
        id: 'test-rule',
        type: RULE_SAVED_OBJECT_TYPE,
        attributes: {
          name: 'My rule',
          alertTypeId: '123',
          schedule: { interval: '10s' },
          params: { bar: true },
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          actions: [],
          enabled: false,
          executionStatus: {},
        },
        references: [],
      };

      encryptedSavedObjects.getDecryptedAsInternalUser.mockResolvedValue(disabledRule);
      unsecuredSavedObjectsClient.create.mockResolvedValue(disabledRule);

      await rulesClient.clone({
        id: disabledRule.id,
        newId: 'cloned-rule',
      });

      const createdAttributes = unsecuredSavedObjectsClient.create.mock.calls[0][1] as RuleDomain;
      expect(createdAttributes.createdBy).toBe('elastic');
      expect(createdAttributes.updatedBy).toBe('elastic');
      expect(createdAttributes.createdByProfileUid).toBe('u_profile_1');
      expect(createdAttributes.updatedByProfileUid).toBe('u_profile_1');
    });

    it('does not copy api key fields from the source rule when cloning an enabled rule', async () => {
      const sourceApiKey = Buffer.from('source-id:source-secret').toString('base64');
      const sourceUiamApiKey = Buffer.from('uiam-id:uiam-secret').toString('base64');
      const freshApiKey = Buffer.from('fresh-id:fresh-secret').toString('base64');

      const enabledRule = {
        id: 'test-rule',
        type: RULE_SAVED_OBJECT_TYPE,
        attributes: {
          name: 'My rule',
          alertTypeId: '123',
          schedule: { interval: '10s' },
          params: { bar: true },
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          actions: [],
          enabled: true,
          executionStatus: {},
          apiKey: sourceApiKey,
          apiKeyOwner: 'user-a',
          apiKeyCreatedByUser: false,
          uiamApiKey: sourceUiamApiKey,
        },
        references: [],
      };

      isAuthenticationTypeApiKeyMock.mockReturnValueOnce(false);
      createAPIKeyMock.mockResolvedValueOnce({
        apiKeysEnabled: true,
        result: { id: 'fresh-id', name: 'fresh', api_key: 'fresh-secret' },
      });
      encryptedSavedObjects.getDecryptedAsInternalUser.mockResolvedValue(enabledRule);
      unsecuredSavedObjectsClient.create.mockResolvedValue(enabledRule);
      taskManager.schedule.mockResolvedValueOnce({
        id: 'scheduled-task-id',
        taskType: 'alerting:123',
        scheduledAt: new Date(),
        attempts: 1,
        status: TaskStatus.Idle,
        runAt: new Date(),
        startedAt: null,
        retryAt: null,
        state: {},
        params: {},
        ownerId: null,
        enabled: true,
      });

      await rulesClient.clone({
        id: enabledRule.id,
        newId: 'cloned-rule',
      });

      const createdAttributes = unsecuredSavedObjectsClient.create.mock.calls[0][1] as RuleDomain;
      expect(createdAttributes.apiKey).toBe(freshApiKey);
      expect(createdAttributes.apiKeyOwner).toBe('elastic');
      expect(createdAttributes.apiKeyCreatedByUser).toBe(false);
      expect(createdAttributes.uiamApiKey).not.toBe(sourceUiamApiKey);
    });
  });

  describe('schedule limit', () => {
    const baseRule = {
      id: 'test-rule',
      type: RULE_SAVED_OBJECT_TYPE,
      attributes: {
        name: 'My rule',
        alertTypeId: '123',
        schedule: { interval: '10s' },
        params: { bar: true },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        actions: [],
        executionStatus: {},
        apiKey: null,
      },
      references: [],
    };

    taskManager.schedule.mockResolvedValue({
      id: 'task-123',
      taskType: 'alerting:123',
      scheduledAt: new Date(),
      attempts: 1,
      status: TaskStatus.Idle,
      runAt: new Date(),
      startedAt: null,
      retryAt: null,
      state: {},
      params: {},
      ownerId: null,
    });

    it('does not call validateScheduleLimit when the rule is disabled', async () => {
      encryptedSavedObjects.getDecryptedAsInternalUser.mockResolvedValue({
        ...baseRule,
        attributes: { ...baseRule.attributes, enabled: false },
      });
      unsecuredSavedObjectsClient.create.mockResolvedValue(baseRule);

      await rulesClient.clone({
        id: baseRule.id,
        newId: 'cloned-rule',
      });

      expect(validateScheduleLimit).not.toHaveBeenCalled();
    });

    it('calls validateScheduleLimit with the correct interval when the rule is enabled', async () => {
      encryptedSavedObjects.getDecryptedAsInternalUser.mockResolvedValue({
        ...baseRule,
        attributes: { ...baseRule.attributes, enabled: true },
      });
      unsecuredSavedObjectsClient.create.mockResolvedValue(baseRule);
      taskManager.schedule.mockResolvedValueOnce({
        id: 'scheduled-task-id',
        taskType: 'alerting:123',
        scheduledAt: new Date(),
        attempts: 1,
        status: TaskStatus.Idle,
        runAt: new Date(),
        startedAt: null,
        retryAt: null,
        state: {},
        params: {},
        ownerId: null,
        enabled: true,
      });

      await rulesClient.clone({
        id: baseRule.id,
        newId: 'cloned-rule',
      });

      expect(validateScheduleLimit).toHaveBeenCalledWith(
        expect.objectContaining({ updatedInterval: '10s' })
      );
    });

    it('throws a circuit breaker error when the schedule limit is exceeded', async () => {
      (validateScheduleLimit as jest.Mock).mockResolvedValue({
        interval: 100,
        intervalAvailable: 50,
      });
      encryptedSavedObjects.getDecryptedAsInternalUser.mockResolvedValue({
        ...baseRule,
        attributes: { ...baseRule.attributes, enabled: true },
      });

      await expect(
        rulesClient.clone({
          id: baseRule.id,
          newId: 'cloned-rule',
        })
      ).rejects.toThrow(/Error validating circuit breaker/i);

      expect(unsecuredSavedObjectsClient.create).not.toHaveBeenCalled();
    });
  });

  describe('actions', () => {
    const rule = {
      id: 'test-rule',
      type: RULE_SAVED_OBJECT_TYPE,
      attributes: {
        name: 'My rule',
        alertTypeId: '123',
        schedule: { interval: '10s' },
        params: {
          bar: true,
        },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        actions: [
          {
            frequency: {
              notifyWhen: 'onActiveAlert' as const,
              summary: false,
              throttle: null,
            },
            group: 'default',
            params: {},
            actionRef: 'action_0',
            actionTypeId: 'test-1',
            uuid: '222',
          },
          {
            params: {},
            actionRef: 'system_action:system_action-id',
            actionTypeId: 'test-2',
            uuid: '222',
          },
        ],
        notifyWhen: 'onActiveAlert',
        executionStatus: {},
        apiKey: Buffer.from('123:abc').toString('base64'),
      },
      references: [
        {
          name: 'action_0',
          type: 'action',
          id: '1',
        },
      ],
    };

    it('transform actions correctly', async () => {
      encryptedSavedObjects.getDecryptedAsInternalUser.mockResolvedValue(rule);
      unsecuredSavedObjectsClient.create.mockResolvedValue(rule);

      const res = await rulesClient.clone({
        id: 'test-rule',
        newId: 'test-rule-2',
      });

      expect(res.actions).toEqual([
        {
          actionTypeId: 'test-1',
          frequency: { notifyWhen: 'onActiveAlert', summary: false, throttle: null },
          group: 'default',
          id: '1',
          params: {},
          uuid: '222',
        },
      ]);

      expect(res.systemActions).toEqual([
        { actionTypeId: 'test-2', id: 'system_action-id', params: {}, uuid: '222' },
      ]);
    });

    it('clones the actions correctly', async () => {
      encryptedSavedObjects.getDecryptedAsInternalUser.mockResolvedValue(rule);
      unsecuredSavedObjectsClient.create.mockResolvedValue(rule);

      await rulesClient.clone({
        id: 'test-rule',
        newId: 'test-rule-2',
      });
      const results = unsecuredSavedObjectsClient.create.mock.calls[0][1] as RuleDomain;

      expect(results.actions).toMatchInlineSnapshot(`
        Array [
          Object {
            "actionRef": "action_0",
            "actionTypeId": "test-1",
            "frequency": Object {
              "notifyWhen": "onActiveAlert",
              "summary": false,
              "throttle": null,
            },
            "group": "default",
            "params": Object {},
            "uuid": "222",
          },
          Object {
            "actionRef": "system_action:system_action-id",
            "actionTypeId": "test-2",
            "params": Object {},
            "uuid": "222",
          },
        ]
      `);
    });
  });

  describe('rule key connector access', () => {
    const sourceRule = {
      id: 'test-rule',
      type: RULE_SAVED_OBJECT_TYPE,
      attributes: {
        name: 'My rule',
        alertTypeId: '123',
        schedule: { interval: '10s' },
        params: { bar: true },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        actions: [{ group: 'default', actionRef: 'action_0', actionTypeId: 'test', params: {} }],
        enabled: true,
        executionStatus: {},
        apiKey: Buffer.from('source-id:source-secret').toString('base64'),
        apiKeyCreatedByUser: false,
      },
      references: [{ name: 'action_0', type: 'action', id: '1' }],
    };

    beforeEach(() => {
      createAPIKeyMock.mockResolvedValue({
        apiKeysEnabled: true,
        result: { id: 'fresh-id', name: 'fresh', api_key: 'fresh-secret' },
      });
      encryptedSavedObjects.getDecryptedAsInternalUser.mockResolvedValue(sourceRule);
      unsecuredSavedObjectsClient.create.mockResolvedValue(sourceRule);
      taskManager.schedule.mockResolvedValue({
        id: 'scheduled-task-id',
        taskType: 'alerting:123',
        scheduledAt: new Date(),
        attempts: 1,
        status: TaskStatus.Idle,
        runAt: new Date(),
        startedAt: null,
        retryAt: null,
        state: {},
        params: {},
        ownerId: null,
        enabled: true,
      });
    });

    it('makes no extra call when the connectors are unrestricted', async () => {
      const { options, getActionsClientWithRequest } = await setupRuleKeyConnectorAccess(
        rulesClientParams,
        []
      );

      await new RulesClient(options).clone({ id: sourceRule.id, newId: 'cloned-rule' });

      expect(getActionsClientWithRequest).not.toHaveBeenCalled();
      expect(unsecuredSavedObjectsClient.create).toHaveBeenCalled();
    });

    it('makes no call while object-level security is off', async () => {
      const actionsClient = await rulesClientParams.getActionsClient();

      await new RulesClient(rulesClientParams).clone({ id: sourceRule.id, newId: 'cloned-rule' });

      expect(actionsClient.getRestrictedConnectorIds).not.toHaveBeenCalled();
      expect(unsecuredSavedObjectsClient.create).toHaveBeenCalled();
    });

    it('validates the new key as the caller before the clone is written', async () => {
      const { options, keyActionsClient } = await setupRuleKeyConnectorAccess(rulesClientParams, [
        '1',
      ]);

      await new RulesClient(options).clone({ id: sourceRule.id, newId: 'cloned-rule' });

      expect(keyActionsClient.ensureConnectorsUsable).toHaveBeenCalledWith(['1']);
      expect(keyActionsClient.ensureConnectorsUsable.mock.invocationCallOrder[0]).toBeLessThan(
        unsecuredSavedObjectsClient.create.mock.invocationCallOrder[0]
      );
    });

    it('refuses the new key and invalidates it', async () => {
      const { options, keyActionsClient } = await setupRuleKeyConnectorAccess(rulesClientParams, [
        '1',
      ]);
      refuseConnector(keyActionsClient, '1');

      const error = await new RulesClient(options)
        .clone({ id: sourceRule.id, newId: 'cloned-rule' })
        .catch((e) => e);

      expect(error.output.statusCode).toBe(403);
      expect(error.message).toBe(`The rule's API key cannot use connector "1"`);
      expect(unsecuredSavedObjectsClient.create).not.toHaveBeenCalled();
      expect(unsecuredSavedObjectsClient.bulkCreate).toHaveBeenCalledWith([
        {
          type: API_KEY_PENDING_INVALIDATION_TYPE,
          attributes: expect.objectContaining({ apiKeyId: 'fresh-id' }),
        },
      ]);
    });
  });
});
