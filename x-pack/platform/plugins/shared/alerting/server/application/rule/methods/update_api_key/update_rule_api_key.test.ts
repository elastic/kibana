/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { RulesClient } from '../../../../rules_client/rules_client';
import { getRulesClientMockParams } from '../../../../test_utils';
import {
  getBeforeSetup,
  refuseConnector,
  setGlobalDate,
  setupRuleKeyConnectorAccess,
} from '../../../../rules_client/tests/lib';
import { bulkMarkApiKeysForInvalidation } from '../../../../invalidate_pending_api_keys/bulk_mark_api_keys_for_invalidation';
import { RULE_SAVED_OBJECT_TYPE } from '../../../../saved_objects';

jest.mock('../../../../invalidate_pending_api_keys/bulk_mark_api_keys_for_invalidation', () => ({
  bulkMarkApiKeysForInvalidation: jest.fn(),
}));

const bulkMarkApiKeysForInvalidationMock = bulkMarkApiKeysForInvalidation as jest.Mock;

const kibanaVersion = 'v7.10.0';
const ruleName = 'fakeRuleName';

const {
  rulesClientParams,
  taskManager,
  ruleTypeRegistry,
  unsecuredSavedObjectsClient,
  encryptedSavedObjects,
  authorization,
  actionsAuthorization,
  auditLogger,
} = getRulesClientMockParams();

beforeEach(() => {
  getBeforeSetup(rulesClientParams, taskManager, ruleTypeRegistry);
  (auditLogger.log as jest.Mock).mockClear();
});

setGlobalDate();

describe('updateRuleApiKey()', () => {
  let rulesClient: RulesClient;
  const existingAlert = {
    id: '1',
    type: RULE_SAVED_OBJECT_TYPE,
    attributes: {
      name: ruleName,
      revision: 0,
      schedule: { interval: '10s' },
      alertTypeId: 'myType',
      consumer: 'myApp',
      enabled: true,
      actions: [
        {
          group: 'default',
          id: '1',
          actionTypeId: '1',
          actionRef: '1',
          params: {
            foo: true,
          },
        },
      ],
    },
    version: '123',
    references: [],
  };
  const existingEncryptedAlert = {
    ...existingAlert,
    attributes: {
      ...existingAlert.attributes,
      apiKey: Buffer.from('123:abc').toString('base64'),
    },
  };

  beforeEach(() => {
    rulesClient = new RulesClient(rulesClientParams);
    unsecuredSavedObjectsClient.get.mockResolvedValue(existingAlert);
    encryptedSavedObjects.getDecryptedAsInternalUser.mockResolvedValue(existingEncryptedAlert);
  });

  test('updates the API key for the alert', async () => {
    rulesClientParams.isAuthenticationTypeAPIKey.mockReturnValueOnce(false);
    rulesClientParams.createAPIKey.mockResolvedValueOnce({
      apiKeysEnabled: true,
      result: { id: '234', name: '123', api_key: 'abc' },
    });
    await rulesClient.updateRuleApiKey({ id: '1' });
    expect(unsecuredSavedObjectsClient.get).not.toHaveBeenCalled();
    expect(encryptedSavedObjects.getDecryptedAsInternalUser).toHaveBeenCalledWith(
      RULE_SAVED_OBJECT_TYPE,
      '1',
      {
        namespace: 'default',
      }
    );
    // The rule is persisted as a whole document, so the stripped API key attributes are really
    // removed rather than merely absent from a merged update payload.
    expect(unsecuredSavedObjectsClient.update).not.toHaveBeenCalled();
    expect(unsecuredSavedObjectsClient.create).toHaveBeenCalledWith(
      RULE_SAVED_OBJECT_TYPE,
      {
        schedule: { interval: '10s' },
        name: ruleName,
        alertTypeId: 'myType',
        consumer: 'myApp',
        enabled: true,
        apiKey: Buffer.from('234:abc').toString('base64'),
        apiKeyOwner: 'elastic',
        apiKeyOwnerProfileUid: null,
        apiKeyCreatedByUser: false,
        revision: 0,
        updatedBy: 'elastic',
        updatedByProfileUid: null,
        updatedAt: '2019-02-12T21:01:22.479Z',
        actions: [
          {
            group: 'default',
            id: '1',
            actionTypeId: '1',
            actionRef: '1',
            params: {
              foo: true,
            },
          },
        ],
        meta: {
          versionApiKeyLastmodified: kibanaVersion,
        },
      },
      { id: '1', overwrite: true, version: '123', references: [] }
    );
    expect(bulkMarkApiKeysForInvalidation).toHaveBeenCalledTimes(1);
    expect(bulkMarkApiKeysForInvalidation).toHaveBeenCalledWith(
      { apiKeys: ['MTIzOmFiYw=='] },
      expect.any(Object),
      expect.any(Object)
    );
  });

  test('updates the UIAM API key for the alert', async () => {
    encryptedSavedObjects.getDecryptedAsInternalUser.mockResolvedValue({
      ...existingEncryptedAlert,
      attributes: {
        ...existingEncryptedAlert.attributes,
        uiamApiKey: 'old-uiam-234:essu_abc',
      },
    });

    rulesClientParams.isAuthenticationTypeAPIKey.mockReturnValueOnce(false);
    rulesClientParams.createAPIKey.mockResolvedValueOnce({
      apiKeysEnabled: true,
      result: { id: '234', name: '123', api_key: 'abc' },
      uiamResult: { id: 'uiam-234', name: 'uiam-123', api_key: 'essu_abc' },
    });
    await rulesClient.updateRuleApiKey({ id: '1' });
    expect(unsecuredSavedObjectsClient.get).not.toHaveBeenCalled();
    expect(unsecuredSavedObjectsClient.create).toHaveBeenCalledWith(
      RULE_SAVED_OBJECT_TYPE,
      {
        schedule: { interval: '10s' },
        name: ruleName,
        alertTypeId: 'myType',
        consumer: 'myApp',
        enabled: true,
        apiKey: Buffer.from('234:abc').toString('base64'),
        uiamApiKey: 'dWlhbS0yMzQ6ZXNzdV9hYmM=',
        uiamApiKeyExternal: false,
        apiKeyOwner: 'elastic',
        apiKeyOwnerProfileUid: null,
        apiKeyCreatedByUser: false,
        revision: 0,
        updatedBy: 'elastic',
        updatedByProfileUid: null,
        updatedAt: '2019-02-12T21:01:22.479Z',
        actions: [
          {
            group: 'default',
            id: '1',
            actionTypeId: '1',
            actionRef: '1',
            params: {
              foo: true,
            },
          },
        ],
        meta: {
          versionApiKeyLastmodified: kibanaVersion,
        },
      },
      { id: '1', overwrite: true, version: '123', references: [] }
    );
    expect(bulkMarkApiKeysForInvalidation).toHaveBeenCalledTimes(1);
    expect(bulkMarkApiKeysForInvalidation).toHaveBeenCalledWith(
      {
        apiKeys: ['MTIzOmFiYw==', 'old-uiam-234:essu_abc'],
      },
      expect.any(Object),
      expect.any(Object)
    );
  });

  test('does not leak stale uiamApiKey when new API key set has no UIAM key', async () => {
    encryptedSavedObjects.getDecryptedAsInternalUser.mockResolvedValue({
      ...existingEncryptedAlert,
      attributes: {
        ...existingEncryptedAlert.attributes,
        uiamApiKey: Buffer.from('stale-uiam:stale-key').toString('base64'),
      },
    });

    rulesClientParams.isAuthenticationTypeAPIKey.mockReturnValueOnce(false);
    rulesClientParams.createAPIKey.mockResolvedValueOnce({
      apiKeysEnabled: true,
      result: { id: '234', name: '123', api_key: 'abc' },
    });
    await rulesClient.updateRuleApiKey({ id: '1' });

    const writtenAttributes = unsecuredSavedObjectsClient.create.mock.calls[0][1];
    expect(writtenAttributes).not.toHaveProperty('uiamApiKey');
    expect(writtenAttributes).not.toHaveProperty('uiamApiKeyExternal');
    // The stale key is queued for invalidation, so it must not remain on the rule: the two have
    // to stay in lockstep or the rule keeps authenticating with a revoked key.
    expect(bulkMarkApiKeysForInvalidation).toHaveBeenCalledWith(
      { apiKeys: ['MTIzOmFiYw==', Buffer.from('stale-uiam:stale-key').toString('base64')] },
      expect.any(Object),
      expect.any(Object)
    );
  });

  test('updates the API key for the alert and does not invalidate the old api key if created by a user authenticated using an api key', async () => {
    encryptedSavedObjects.getDecryptedAsInternalUser.mockResolvedValue({
      ...existingEncryptedAlert,
      attributes: {
        ...existingEncryptedAlert.attributes,
        apiKeyCreatedByUser: true,
      },
    });
    rulesClientParams.isAuthenticationTypeAPIKey.mockReturnValueOnce(false);
    rulesClientParams.createAPIKey.mockResolvedValueOnce({
      apiKeysEnabled: true,
      result: { id: '234', name: '123', api_key: 'abc' },
    });
    await rulesClient.updateRuleApiKey({ id: '1' });
    expect(unsecuredSavedObjectsClient.get).not.toHaveBeenCalled();
    expect(encryptedSavedObjects.getDecryptedAsInternalUser).toHaveBeenCalledWith(
      RULE_SAVED_OBJECT_TYPE,
      '1',
      {
        namespace: 'default',
      }
    );
    expect(unsecuredSavedObjectsClient.create).toHaveBeenCalledWith(
      RULE_SAVED_OBJECT_TYPE,
      {
        schedule: { interval: '10s' },
        name: ruleName,
        alertTypeId: 'myType',
        consumer: 'myApp',
        enabled: true,
        apiKey: Buffer.from('234:abc').toString('base64'),
        apiKeyOwner: 'elastic',
        apiKeyOwnerProfileUid: null,
        apiKeyCreatedByUser: false,
        revision: 0,
        updatedBy: 'elastic',
        updatedByProfileUid: null,
        updatedAt: '2019-02-12T21:01:22.479Z',
        actions: [
          {
            group: 'default',
            id: '1',
            actionTypeId: '1',
            actionRef: '1',
            params: {
              foo: true,
            },
          },
        ],
        meta: {
          versionApiKeyLastmodified: kibanaVersion,
        },
      },
      { id: '1', overwrite: true, version: '123', references: [] }
    );
    expect(bulkMarkApiKeysForInvalidation).not.toHaveBeenCalled();
  });

  test('calls the authentication API key function if the user is authenticated using an api key', async () => {
    encryptedSavedObjects.getDecryptedAsInternalUser.mockResolvedValue({
      ...existingEncryptedAlert,
      attributes: {
        ...existingEncryptedAlert.attributes,
        apiKeyCreatedByUser: true,
      },
    });
    rulesClientParams.isAuthenticationTypeAPIKey.mockReturnValueOnce(true);
    rulesClientParams.getAuthenticationAPIKey.mockReturnValueOnce({
      apiKeysEnabled: true,
      result: { id: '234', name: '123', api_key: 'abc' },
    });
    await rulesClient.updateRuleApiKey({ id: '1' });
    expect(unsecuredSavedObjectsClient.get).not.toHaveBeenCalled();
    expect(encryptedSavedObjects.getDecryptedAsInternalUser).toHaveBeenCalledWith(
      RULE_SAVED_OBJECT_TYPE,
      '1',
      {
        namespace: 'default',
      }
    );
    expect(unsecuredSavedObjectsClient.create).toHaveBeenCalledWith(
      RULE_SAVED_OBJECT_TYPE,
      {
        schedule: { interval: '10s' },
        name: ruleName,
        alertTypeId: 'myType',
        consumer: 'myApp',
        enabled: true,
        apiKey: Buffer.from('234:abc').toString('base64'),
        apiKeyOwner: 'elastic',
        apiKeyOwnerProfileUid: null,
        apiKeyCreatedByUser: true,
        revision: 0,
        updatedBy: 'elastic',
        updatedByProfileUid: null,
        updatedAt: '2019-02-12T21:01:22.479Z',
        actions: [
          {
            group: 'default',
            id: '1',
            actionTypeId: '1',
            actionRef: '1',
            params: {
              foo: true,
            },
          },
        ],
        meta: {
          versionApiKeyLastmodified: kibanaVersion,
        },
      },
      { id: '1', overwrite: true, version: '123', references: [] }
    );
    expect(bulkMarkApiKeysForInvalidation).not.toHaveBeenCalled();
  });

  test('throws an error if API key creation throws', async () => {
    rulesClientParams.createAPIKey.mockImplementation(() => {
      throw new Error('no');
    });
    await expect(
      async () => await rulesClient.updateRuleApiKey({ id: '1' })
    ).rejects.toThrowErrorMatchingInlineSnapshot(
      `"Error updating API key for rule: could not create API key - no"`
    );
  });

  test('throws an error if API params do not match the schema', async () => {
    await expect(
      // @ts-ignore: this is what we are testing
      async () => await rulesClient.updateRuleApiKey({ id: 1 })
    ).rejects.toThrowErrorMatchingInlineSnapshot(
      `"Error validating update api key parameters - [id]: expected value of type [string] but got [number]"`
    );
  });

  test('falls back to SOC when getDecryptedAsInternalUser throws an error', async () => {
    rulesClientParams.createAPIKey.mockResolvedValueOnce({
      apiKeysEnabled: true,
      result: { id: '234', name: '123', api_key: 'abc' },
    });
    encryptedSavedObjects.getDecryptedAsInternalUser.mockRejectedValueOnce(new Error('Fail'));

    await rulesClient.updateRuleApiKey({ id: '1' });
    expect(unsecuredSavedObjectsClient.get).toHaveBeenCalledWith(RULE_SAVED_OBJECT_TYPE, '1');
    expect(encryptedSavedObjects.getDecryptedAsInternalUser).toHaveBeenCalledWith(
      RULE_SAVED_OBJECT_TYPE,
      '1',
      {
        namespace: 'default',
      }
    );
    expect(unsecuredSavedObjectsClient.create).toHaveBeenCalledWith(
      RULE_SAVED_OBJECT_TYPE,
      {
        schedule: { interval: '10s' },
        name: ruleName,
        alertTypeId: 'myType',
        consumer: 'myApp',
        enabled: true,
        apiKey: Buffer.from('234:abc').toString('base64'),
        apiKeyCreatedByUser: false,
        apiKeyOwner: 'elastic',
        apiKeyOwnerProfileUid: null,
        revision: 0,
        updatedAt: '2019-02-12T21:01:22.479Z',
        updatedBy: 'elastic',
        updatedByProfileUid: null,
        actions: [
          {
            group: 'default',
            id: '1',
            actionTypeId: '1',
            actionRef: '1',
            params: {
              foo: true,
            },
          },
        ],
        meta: {
          versionApiKeyLastmodified: kibanaVersion,
        },
      },
      { id: '1', overwrite: true, version: '123', references: [] }
    );
  });

  test('swallows error when invalidate API key throws', async () => {
    bulkMarkApiKeysForInvalidationMock.mockImplementationOnce(() => new Error('Fail'));

    await rulesClient.updateRuleApiKey({ id: '1' });
    expect(unsecuredSavedObjectsClient.create).toHaveBeenCalled();
    expect(bulkMarkApiKeysForInvalidation).toHaveBeenCalledTimes(1);
    expect(bulkMarkApiKeysForInvalidation).toHaveBeenCalledWith(
      { apiKeys: ['MTIzOmFiYw=='] },
      expect.any(Object),
      expect.any(Object)
    );
  });

  test('swallows error when getting decrypted object throws', async () => {
    encryptedSavedObjects.getDecryptedAsInternalUser.mockRejectedValueOnce(new Error('Fail'));

    await rulesClient.updateRuleApiKey({ id: '1' });
    // The previous keys cannot be read, so they cannot be invalidated. The rotation still
    // proceeds so this endpoint stays the recovery path for an undecryptable rule, and the log
    // records that those keys were abandoned.
    expect(rulesClientParams.logger.error).toHaveBeenCalledWith(
      'updateApiKey(): Failed to load API key to invalidate on alert 1: Fail. The previous API keys of this rule will be abandoned without being invalidated.'
    );
    expect(unsecuredSavedObjectsClient.create).toHaveBeenCalled();
    expect(bulkMarkApiKeysForInvalidation).not.toHaveBeenCalled();
  });

  test('throws when unsecuredSavedObjectsClient update fails and invalidates newly created API key', async () => {
    rulesClientParams.createAPIKey.mockResolvedValueOnce({
      apiKeysEnabled: true,
      result: { id: '234', name: '234', api_key: 'abc' },
    });
    unsecuredSavedObjectsClient.create.mockRejectedValueOnce(new Error('Fail'));

    await expect(
      rulesClient.updateRuleApiKey({ id: '1' })
    ).rejects.toThrowErrorMatchingInlineSnapshot(`"Fail"`);
    expect(bulkMarkApiKeysForInvalidation).toHaveBeenCalledTimes(1);
    expect(bulkMarkApiKeysForInvalidation).toHaveBeenCalledWith(
      { apiKeys: ['MjM0OmFiYw=='] },
      expect.any(Object),
      expect.any(Object)
    );
  });

  describe('rule key connector access', () => {
    const references = [
      { type: 'action', id: 'restricted', name: 'action_0' },
      { type: 'action', id: 'public', name: 'action_1' },
    ];
    const newApiKey = Buffer.from('234:abc').toString('base64');

    beforeEach(() => {
      encryptedSavedObjects.getDecryptedAsInternalUser.mockResolvedValue({
        ...existingEncryptedAlert,
        references,
      });
      rulesClientParams.createAPIKey.mockResolvedValue({
        apiKeysEnabled: true,
        result: { id: '234', name: '123', api_key: 'abc' },
      });
    });

    test('makes no extra call when every connector is unrestricted', async () => {
      const { options, actionsClient, getActionsClientWithRequest } =
        await setupRuleKeyConnectorAccess(rulesClientParams, []);

      await new RulesClient(options).updateRuleApiKey({ id: '1' });

      expect(actionsClient.getRestrictedConnectorIds).toHaveBeenCalledWith([
        'restricted',
        'public',
      ]);
      expect(getActionsClientWithRequest).not.toHaveBeenCalled();
      expect(unsecuredSavedObjectsClient.create).toHaveBeenCalledTimes(1);
    });

    test('makes no call while object-level security is off', async () => {
      const actionsClient = await rulesClientParams.getActionsClient();

      await new RulesClient(rulesClientParams).updateRuleApiKey({ id: '1' });

      expect(actionsClient.getRestrictedConnectorIds).not.toHaveBeenCalled();
      expect(unsecuredSavedObjectsClient.create).toHaveBeenCalledTimes(1);
    });

    test('validates the new key as the caller before the rule is written', async () => {
      const { options, keyActionsClient } = await setupRuleKeyConnectorAccess(rulesClientParams, [
        'restricted',
      ]);

      await new RulesClient(options).updateRuleApiKey({ id: '1' });

      expect(keyActionsClient.ensureConnectorsUsable).toHaveBeenCalledWith(['restricted']);
      expect(keyActionsClient.ensureConnectorsUsable.mock.invocationCallOrder[0]).toBeLessThan(
        unsecuredSavedObjectsClient.create.mock.invocationCallOrder[0]
      );
      expect(unsecuredSavedObjectsClient.create).toHaveBeenCalledTimes(1);
    });

    test('refuses the new key and keeps the previous one', async () => {
      const { options, keyActionsClient } = await setupRuleKeyConnectorAccess(rulesClientParams, [
        'restricted',
      ]);
      refuseConnector(keyActionsClient, 'restricted');

      await expect(new RulesClient(options).updateRuleApiKey({ id: '1' })).rejects.toThrow(
        `The rule's API key cannot use connector "restricted"`
      );

      // Only the new key is invalidated: the rule still holds the previous one.
      expect(unsecuredSavedObjectsClient.create).not.toHaveBeenCalled();
      expect(bulkMarkApiKeysForInvalidation).toHaveBeenCalledTimes(1);
      expect(bulkMarkApiKeysForInvalidation).toHaveBeenCalledWith(
        { apiKeys: [newApiKey] },
        expect.any(Object),
        expect.any(Object)
      );
    });
  });

  describe('authorization', () => {
    test('ensures user is authorised to updateRuleApiKey this type of alert under the consumer', async () => {
      await rulesClient.updateRuleApiKey({ id: '1' });

      expect(actionsAuthorization.ensureAuthorized).toHaveBeenCalledWith({ operation: 'execute' });
      expect(authorization.ensureAuthorized).toHaveBeenCalledWith({
        entity: 'rule',
        consumer: 'myApp',
        operation: 'updateApiKey',
        ruleTypeId: 'myType',
      });
    });

    test('throws when user is not authorised to updateRuleApiKey this type of alert', async () => {
      authorization.ensureAuthorized.mockRejectedValue(
        new Error(`Unauthorized to updateRuleApiKey a "myType" alert for "myApp"`)
      );

      await expect(rulesClient.updateRuleApiKey({ id: '1' })).rejects.toMatchInlineSnapshot(
        `[Error: Unauthorized to updateRuleApiKey a "myType" alert for "myApp"]`
      );

      expect(authorization.ensureAuthorized).toHaveBeenCalledWith({
        entity: 'rule',
        consumer: 'myApp',
        operation: 'updateApiKey',
        ruleTypeId: 'myType',
      });
    });
  });

  describe('auditLogger', () => {
    test('logs audit event when updating the API key of a rule', async () => {
      await rulesClient.updateRuleApiKey({ id: '1' });

      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({
            action: 'rule_update_api_key',
            outcome: 'unknown',
          }),
          kibana: {
            saved_object: { id: '1', type: RULE_SAVED_OBJECT_TYPE, name: ruleName },
          },
        })
      );
    });

    test('logs audit event when not authorised to update the API key of a rule', async () => {
      authorization.ensureAuthorized.mockRejectedValue(new Error('Unauthorized'));

      await expect(rulesClient.updateRuleApiKey({ id: '1' })).rejects.toThrow();
      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({
            outcome: 'failure',
            action: 'rule_update_api_key',
          }),
          kibana: {
            saved_object: {
              id: '1',
              type: RULE_SAVED_OBJECT_TYPE,
              name: ruleName,
            },
          },
          error: {
            code: 'Error',
            message: 'Unauthorized',
          },
        })
      );
    });
  });

  describe('change tracking', () => {
    const updatedRuleSO = {
      id: '1',
      type: RULE_SAVED_OBJECT_TYPE,
      updated_at: '2023-03-05T10:30:00.000Z',
      attributes: {
        name: ruleName,
        alertTypeId: 'myType',
        consumer: 'myApp',
        enabled: true,
        apiKey: Buffer.from('234:abc').toString('base64'),
        apiKeyOwner: 'elastic',
        apiKeyCreatedByUser: false,
        revision: 0,
        updatedBy: 'elastic',
        updatedByProfileUid: null,
        createdAt: '2019-02-12T21:01:22.479Z',
        updatedAt: '2019-02-12T21:01:22.479Z',
        actions: [],
      },
      references: [{ id: 'action-1', name: 'action_0', type: 'action' }],
    };

    const createChangeTrackingService = () => ({
      log: jest.fn().mockResolvedValue(undefined),
      logBulk: jest.fn().mockResolvedValue(undefined),
      getHistory: jest.fn().mockResolvedValue({ items: [], total: 0 }),
    });

    const setRuleType = (overrides: { trackChanges?: boolean } = {}) => {
      ruleTypeRegistry.get.mockReturnValue({
        id: 'myType',
        name: 'Test',
        actionGroups: [{ id: 'default', name: 'Default' }],
        recoveryActionGroup: { id: 'recovered', name: 'Recovered' },
        defaultActionGroupId: 'default',
        minimumLicenseRequired: 'basic',
        isExportable: true,
        async executor() {
          return { state: {} };
        },
        category: 'test',
        producer: 'alerts',
        solution: 'stack' as const,
        validate: { params: { validate: (params) => params } },
        validLegacyConsumers: [],
        trackChanges: true,
        ...overrides,
      });
    };

    test('logs the change exactly once after the saved object update succeeds', async () => {
      const changeTrackingService = createChangeTrackingService();
      const trackingClient = new RulesClient({ ...rulesClientParams, changeTrackingService });
      setRuleType();

      rulesClientParams.createAPIKey.mockResolvedValueOnce({
        apiKeysEnabled: true,
        result: { id: '234', name: '123', api_key: 'abc' },
      });
      unsecuredSavedObjectsClient.create.mockResolvedValueOnce(updatedRuleSO);

      await trackingClient.updateRuleApiKey({ id: '1' });

      expect(unsecuredSavedObjectsClient.create).toHaveBeenCalledTimes(1);
      expect(changeTrackingService.logBulk).toHaveBeenCalledTimes(1);
      // Single-rule callers fall back to ruleSOs.length for bulkCount.
      expect(changeTrackingService.logBulk).toHaveBeenCalledWith(
        [expect.objectContaining({ objectId: '1', module: 'stack' })],
        {
          action: 'rule_update_api_key',
          spaceId: 'default',
        }
      );
    });

    test('captures the full post-update attributes of the rule', async () => {
      const changeTrackingService = createChangeTrackingService();
      const trackingClient = new RulesClient({ ...rulesClientParams, changeTrackingService });
      setRuleType();

      rulesClientParams.createAPIKey.mockResolvedValueOnce({
        apiKeysEnabled: true,
        result: { id: '234', name: '123', api_key: 'abc' },
      });
      unsecuredSavedObjectsClient.create.mockResolvedValueOnce(updatedRuleSO);

      await trackingClient.updateRuleApiKey({ id: '1' });

      expect(changeTrackingService.logBulk).toHaveBeenCalledWith(
        [
          expect.objectContaining({
            snapshot: expect.objectContaining({
              id: '1',
              name: ruleName,
              alertTypeId: 'myType',
              consumer: 'myApp',
              apiKey: Buffer.from('234:abc').toString('base64'),
              createdAt: '2019-02-12T21:01:22.479Z',
              updatedAt: '2019-02-12T21:01:22.479Z',
            }),
          }),
        ],
        expect.any(Object)
      );
    });

    test('captures the context of the rule', async () => {
      const changeTrackingService = createChangeTrackingService();
      const trackingClient = new RulesClient({ ...rulesClientParams, changeTrackingService });
      setRuleType();

      rulesClientParams.createAPIKey.mockResolvedValueOnce({
        apiKeysEnabled: true,
        result: { id: '234', name: '123', api_key: 'abc' },
      });
      unsecuredSavedObjectsClient.create.mockResolvedValueOnce(updatedRuleSO);

      await trackingClient.updateRuleApiKey({ id: '1' });

      expect(changeTrackingService.logBulk).toHaveBeenCalledWith(
        [
          expect.objectContaining({
            objectId: '1',
            objectType: RULE_SAVED_OBJECT_TYPE,
            module: 'stack',
          }),
        ],
        expect.any(Object)
      );
    });

    test('stamps the change with updated_at from the saved object', async () => {
      const changeTrackingService = createChangeTrackingService();
      const trackingClient = new RulesClient({ ...rulesClientParams, changeTrackingService });
      setRuleType();

      rulesClientParams.createAPIKey.mockResolvedValueOnce({
        apiKeysEnabled: true,
        result: { id: '234', name: '123', api_key: 'abc' },
      });
      unsecuredSavedObjectsClient.create.mockResolvedValueOnce(updatedRuleSO);

      await trackingClient.updateRuleApiKey({ id: '1' });

      expect(changeTrackingService.logBulk).toHaveBeenCalledTimes(1);
      const [changes] = changeTrackingService.logBulk.mock.calls[0];
      expect(changes[0].timestamp).toBe('2023-03-05T10:30:00.000Z');
    });

    test('logs the change only after the OCC retry succeeds (no logging on the failed attempt)', async () => {
      const { SavedObjectsErrorHelpers } = jest.requireActual('@kbn/core/server');
      const changeTrackingService = createChangeTrackingService();
      const trackingClient = new RulesClient({ ...rulesClientParams, changeTrackingService });
      setRuleType();

      rulesClientParams.createAPIKey
        .mockResolvedValueOnce({
          apiKeysEnabled: true,
          result: { id: '234', name: '123', api_key: 'abc' },
        })
        .mockResolvedValueOnce({
          apiKeysEnabled: true,
          result: { id: '345', name: '345', api_key: 'def' },
        });
      // First attempt: SO update fails with a 409 conflict — `retryIfConflicts` retries.
      // Second attempt: SO update succeeds — change tracking should be invoked exactly once.
      unsecuredSavedObjectsClient.create
        .mockRejectedValueOnce(
          SavedObjectsErrorHelpers.createConflictError(RULE_SAVED_OBJECT_TYPE, '1')
        )
        .mockResolvedValueOnce(updatedRuleSO);

      await trackingClient.updateRuleApiKey({ id: '1' });

      expect(unsecuredSavedObjectsClient.create).toHaveBeenCalledTimes(2);
      expect(changeTrackingService.logBulk).toHaveBeenCalledTimes(1);
      expect(changeTrackingService.logBulk).toHaveBeenCalledWith(
        [expect.objectContaining({ objectId: '1' })],
        expect.objectContaining({ action: 'rule_update_api_key' })
      );
    });

    test('does not log when the saved object update fails with a non-retryable error', async () => {
      const changeTrackingService = createChangeTrackingService();
      const trackingClient = new RulesClient({ ...rulesClientParams, changeTrackingService });
      setRuleType();

      rulesClientParams.createAPIKey.mockResolvedValueOnce({
        apiKeysEnabled: true,
        result: { id: '234', name: '123', api_key: 'abc' },
      });
      unsecuredSavedObjectsClient.create.mockRejectedValueOnce(new Error('boom'));

      await expect(trackingClient.updateRuleApiKey({ id: '1' })).rejects.toThrow('boom');
      expect(changeTrackingService.logBulk).not.toHaveBeenCalled();
    });

    test('does not log when rule type opts out of tracking', async () => {
      const changeTrackingService = createChangeTrackingService();
      const trackingClient = new RulesClient({ ...rulesClientParams, changeTrackingService });
      setRuleType({ trackChanges: false });

      rulesClientParams.createAPIKey.mockResolvedValueOnce({
        apiKeysEnabled: true,
        result: { id: '234', name: '123', api_key: 'abc' },
      });
      unsecuredSavedObjectsClient.create.mockResolvedValueOnce(updatedRuleSO);

      await trackingClient.updateRuleApiKey({ id: '1' });

      expect(changeTrackingService.logBulk).not.toHaveBeenCalled();
    });

    test('captures rule.revision in object.sequence', async () => {
      const changeTrackingService = createChangeTrackingService();
      const trackingClient = new RulesClient({ ...rulesClientParams, changeTrackingService });
      setRuleType();

      rulesClientParams.createAPIKey.mockResolvedValueOnce({
        apiKeysEnabled: true,
        result: { id: '234', name: '123', api_key: 'abc' },
      });
      unsecuredSavedObjectsClient.create.mockResolvedValueOnce(updatedRuleSO);

      await trackingClient.updateRuleApiKey({ id: '1' });

      expect(changeTrackingService.logBulk).toHaveBeenCalledWith(
        [
          expect.objectContaining({
            sequence: 0,
          }),
        ],
        expect.any(Object)
      );
    });
  });
});
