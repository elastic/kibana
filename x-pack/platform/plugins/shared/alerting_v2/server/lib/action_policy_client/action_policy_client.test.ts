/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { setImmediate as realSetImmediate } from 'timers';
import Boom from '@hapi/boom';
import { SavedObjectsErrorHelpers } from '@kbn/core-saved-objects-server';
import { httpServerMock } from '@kbn/core-http-server-internal/mocks';
import type { UserProfileServiceStart } from '@kbn/core-user-profile-server';
import type { Logger, SavedObjectsClientContract } from '@kbn/core/server';
import {
  ACTION_POLICY_SAVED_OBJECT_TYPE,
  type ActionPolicySavedObjectAttributes,
} from '../../saved_objects';
import type { ApiKeyServiceContract } from '../services/api_key_service/api_key_service';
import { createMockApiKeyService } from '../services/api_key_service/api_key_service.mock';
import type {
  ActionPolicyRoutingTagSource,
  ActionPolicySavedObjectService,
} from '../services/action_policy_saved_object_service/action_policy_saved_object_service';
import {
  createMockEncryptedSavedObjects,
  createActionPolicySavedObjectService,
} from '../services/action_policy_saved_object_service/action_policy_saved_object_service.mock';
import type { UserService } from '../services/user_service/user_service';
import { createUserService } from '../services/user_service/user_service.mock';
import type { LoggerService } from '../services/logger_service/logger_service';
import { createLoggerService } from '../services/logger_service/logger_service.mock';
import { createMockLicenseService } from '../services/license_service/license_service.mock';
import type { ActionPolicyEventPublisher } from '../events/action_policy_event_publisher/action_policy_event_publisher';
import { createActionPolicyEventPublisher } from '../events/action_policy_event_publisher/action_policy_event_publisher.mock';
import type { AlertingDomainEvent, AlertingPublisherContext } from '../events/domain_events';
import type { EventBus } from '../events/event_bus';
import type { UpdateActionPolicyData } from '@kbn/alerting-v2-schemas';
import { ALERTING_ERROR_CODES, ALERTING_LOG_CODES } from '../errors/error_codes';
import { ActionPolicyClient } from './action_policy_client';

describe('ActionPolicyClient', () => {
  let client: ActionPolicyClient;
  let actionPolicySavedObjectService: ActionPolicySavedObjectService;
  let mockSavedObjectsClient: jest.Mocked<SavedObjectsClientContract>;
  let userService: UserService;
  let userProfileService: jest.Mocked<UserProfileServiceStart>;
  let apiKeyService: jest.Mocked<ApiKeyServiceContract>;
  let loggerService: LoggerService;
  let mockLogger: jest.Mocked<Logger>;
  let mockEncryptedSavedObjects: ReturnType<typeof createMockEncryptedSavedObjects>;
  let mockEsoClient: ReturnType<ReturnType<typeof createMockEncryptedSavedObjects>['getClient']>;
  let licenseService: ReturnType<typeof createMockLicenseService>;
  let eventPublisher: ActionPolicyEventPublisher;
  let eventBus: jest.Mocked<EventBus<AlertingDomainEvent, AlertingPublisherContext>>;

  beforeAll(() => {
    jest.useFakeTimers().setSystemTime(new Date('2025-01-01T00:00:00.000Z'));
  });

  beforeEach(() => {
    jest.clearAllMocks();

    ({ actionPolicySavedObjectService, mockSavedObjectsClient } =
      createActionPolicySavedObjectService());
    ({ userService, userProfileService } = createUserService());
    apiKeyService = createMockApiKeyService();
    ({ loggerService, mockLogger } = createLoggerService());
    mockEncryptedSavedObjects = createMockEncryptedSavedObjects((id) => {
      if (id === 'policy-id-update-1') return { apiKey: 'old-api-key', createdByUser: false };
      if (id === 'policy-id-update-key-1') return { apiKey: 'old-api-key', createdByUser: false };
      if (id === 'policy-id-update-key-user')
        return { apiKey: 'user-created-key', createdByUser: true };
      if (id === 'policy-id-del-1') return { apiKey: 'some-key', createdByUser: false };
      return null;
    });
    mockEsoClient = mockEncryptedSavedObjects.getClient();

    licenseService = createMockLicenseService();
    ({ publisher: eventPublisher, eventBus } = createActionPolicyEventPublisher());
    jest.spyOn(eventPublisher, 'emitActionPolicyCreated');
    jest.spyOn(eventPublisher, 'emitActionPolicyUpdated');
    jest.spyOn(eventPublisher, 'emitActionPolicyDeleted');
    jest.spyOn(eventPublisher, 'emitActionPolicyEnabled');
    jest.spyOn(eventPublisher, 'emitActionPolicyDisabled');

    client = new ActionPolicyClient(
      actionPolicySavedObjectService,
      userService,
      apiKeyService,
      mockEsoClient as any,
      'default',
      licenseService,
      loggerService,
      httpServerMock.createKibanaRequest(),
      'user',
      eventPublisher
    );

    userProfileService.getCurrentProfileId.mockResolvedValue('elastic_profile_uid');

    mockSavedObjectsClient.create.mockResolvedValue({
      id: 'policy-id-default',
      type: ACTION_POLICY_SAVED_OBJECT_TYPE,
      attributes: {} as ActionPolicySavedObjectAttributes,
      references: [],
      version: 'WzEsMV0=',
    });
    mockSavedObjectsClient.update.mockResolvedValue({
      id: 'policy-id-default',
      type: ACTION_POLICY_SAVED_OBJECT_TYPE,
      attributes: {} as ActionPolicySavedObjectAttributes,
      references: [],
      version: 'WzEsMV0=',
    });
    mockSavedObjectsClient.delete.mockResolvedValue({});
  });

  afterAll(() => {
    jest.useRealTimers();
  });

  describe('createActionPolicy', () => {
    it('creates a action policy with correct attributes including API key', async () => {
      mockSavedObjectsClient.create.mockResolvedValueOnce({
        id: 'policy-id-1',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        attributes: {} as ActionPolicySavedObjectAttributes,
        references: [],
        version: 'WzEsMV0=',
      });

      const res = await client.createActionPolicy({
        data: {
          name: 'my-policy',
          description: 'my-policy description',
          destinations: [{ type: 'workflow', id: 'my-workflow' }],
          id: 'policy-id-1',
        },
      });

      expect(apiKeyService.create).toHaveBeenCalledWith('Action Policy: my-policy');

      expect(mockSavedObjectsClient.create).toHaveBeenCalledWith(
        ACTION_POLICY_SAVED_OBJECT_TYPE,
        expect.objectContaining({
          name: 'my-policy',
          description: 'my-policy description',
          enabled: true,
          destinations: [{ type: 'workflow', id: 'my-workflow' }],
          apiKey: 'encoded-es-api-key',
          apiKeyOwner: 'test-user',
          apiKeyCreatedByUser: false,
          createdBy: { profile_uid: 'elastic_profile_uid' },
          updatedBy: { profile_uid: 'elastic_profile_uid' },
          createdAt: '2025-01-01T00:00:00.000Z',
          updatedAt: '2025-01-01T00:00:00.000Z',
        }),
        { id: 'policy-id-1', overwrite: false }
      );

      expect(res).toEqual(
        expect.objectContaining({
          id: 'policy-id-1',
          name: 'my-policy',
          description: 'my-policy description',
          enabled: true,
          destinations: [{ type: 'workflow', id: 'my-workflow' }],
          created_by: { profile_uid: 'elastic_profile_uid' },
          updated_by: { profile_uid: 'elastic_profile_uid' },
          created_at: '2025-01-01T00:00:00.000Z',
          updated_at: '2025-01-01T00:00:00.000Z',
        })
      );
    });

    it('creates a disabled policy when the body sets enabled=false', async () => {
      mockSavedObjectsClient.create.mockResolvedValueOnce({
        id: 'policy-id-disabled',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        attributes: {} as ActionPolicySavedObjectAttributes,
        references: [],
        version: 'WzEsMV0=',
      });

      const res = await client.createActionPolicy({
        data: {
          name: 'disabled-policy',
          destinations: [{ type: 'workflow', id: 'my-workflow' }],
          enabled: false,
          id: 'policy-id-disabled',
        },
      });

      expect(mockSavedObjectsClient.create).toHaveBeenCalledWith(
        ACTION_POLICY_SAVED_OBJECT_TYPE,
        expect.objectContaining({ enabled: false }),
        { id: 'policy-id-disabled', overwrite: false }
      );
      expect(res.enabled).toBe(false);
    });

    it('trims surrounding whitespace from the policy name for the API key and stored attributes', async () => {
      mockSavedObjectsClient.create.mockResolvedValueOnce({
        id: 'policy-id-1',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        attributes: {} as ActionPolicySavedObjectAttributes,
        references: [],
        version: 'WzEsMV0=',
      });

      await client.createActionPolicy({
        data: {
          name: '  my-policy  ',
          description: 'my-policy description',
          destinations: [{ type: 'workflow', id: 'my-workflow' }],
        },
      });

      expect(apiKeyService.create).toHaveBeenCalledWith('Action Policy: my-policy');
      expect(mockSavedObjectsClient.create).toHaveBeenCalledWith(
        ACTION_POLICY_SAVED_OBJECT_TYPE,
        expect.objectContaining({ name: 'my-policy' }),
        expect.anything()
      );
    });

    it('creates a action policy without custom id', async () => {
      mockSavedObjectsClient.create.mockImplementationOnce(async (_type, _attrs, options) => {
        return {
          id: (options?.id ?? 'auto-generated-id') as string,
          type: ACTION_POLICY_SAVED_OBJECT_TYPE,
          attributes: {} as ActionPolicySavedObjectAttributes,
          references: [],
          version: 'WzEsMV0=',
        };
      });

      const res = await client.createActionPolicy({
        data: {
          name: 'my-policy',
          description: 'my-policy description',
          destinations: [{ type: 'workflow', id: 'my-workflow' }],
        },
      });

      expect(mockSavedObjectsClient.create).toHaveBeenCalledWith(
        ACTION_POLICY_SAVED_OBJECT_TYPE,
        expect.objectContaining({
          name: 'my-policy',
          description: 'my-policy description',
          enabled: true,
          destinations: [{ type: 'workflow', id: 'my-workflow' }],
          apiKey: 'encoded-es-api-key',
          apiKeyOwner: 'test-user',
          apiKeyCreatedByUser: false,
          createdBy: { profile_uid: 'elastic_profile_uid' },
          updatedBy: { profile_uid: 'elastic_profile_uid' },
        }),
        expect.objectContaining({
          overwrite: false,
          id: expect.any(String),
        })
      );

      expect(res.id).toEqual(expect.any(String));
      expect(res.name).toBe('my-policy');
      expect(res.description).toBe('my-policy description');
      expect(res.destinations).toEqual([{ type: 'workflow', id: 'my-workflow' }]);
    });

    // Only `_enable`/`_disable` move lifecycle state, so a create always lands enabled.
    it('creates an enabled policy at a caller-chosen id', async () => {
      mockSavedObjectsClient.create.mockResolvedValueOnce({
        id: 'policy-id-chosen',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        attributes: {} as ActionPolicySavedObjectAttributes,
        references: [],
        version: 'WzEsMV0=',
      });

      const res = await client.createActionPolicy({
        data: {
          name: 'my-policy',
          description: 'my-policy description',
          destinations: [{ type: 'workflow', id: 'my-workflow' }],
          id: 'policy-id-chosen',
        },
      });

      expect(mockSavedObjectsClient.create).toHaveBeenCalledWith(
        ACTION_POLICY_SAVED_OBJECT_TYPE,
        expect.objectContaining({ enabled: true }),
        { id: 'policy-id-chosen', overwrite: false }
      );
      expect(res).toEqual(expect.objectContaining({ id: 'policy-id-chosen', enabled: true }));
    });

    it('defaults to an enabled policy when options.enabled is omitted', async () => {
      mockSavedObjectsClient.create.mockResolvedValueOnce({
        id: 'policy-id-default-enabled',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        attributes: {} as ActionPolicySavedObjectAttributes,
        references: [],
        version: 'WzEsMV0=',
      });

      const res = await client.createActionPolicy({
        data: {
          name: 'my-policy',
          description: 'my-policy description',
          destinations: [{ type: 'workflow', id: 'my-workflow' }],
          id: 'policy-id-default-enabled',
        },
      });

      expect(res).toEqual(
        expect.objectContaining({ id: 'policy-id-default-enabled', enabled: true })
      );
    });

    it('leaves tags off the document on create', async () => {
      mockSavedObjectsClient.create.mockResolvedValueOnce({
        id: 'policy-no-tags',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        attributes: {} as ActionPolicySavedObjectAttributes,
        references: [],
        version: 'WzEsMV0=',
      });

      await client.createActionPolicy({
        data: {
          name: 'no-tags-policy',
          description: 'policy without tags',
          destinations: [{ type: 'workflow', id: 'my-workflow' }],
          id: 'policy-no-tags',
        },
      });

      const [, attributes] = mockSavedObjectsClient.create.mock.calls[0];
      expect(attributes).not.toHaveProperty('tags');
    });

    it('throws 400 when data is invalid', async () => {
      await expect(
        client.createActionPolicy({
          data: {
            name: 'my-policy',
            description: 'my-policy description',
            destinations: [],
          },
        })
      ).rejects.toMatchObject({
        output: { statusCode: 400 },
      });

      expect(mockSavedObjectsClient.create).not.toHaveBeenCalled();
    });

    it('throws 409 conflict when id already exists', async () => {
      mockSavedObjectsClient.create.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createConflictError(
          ACTION_POLICY_SAVED_OBJECT_TYPE,
          'policy-id-conflict'
        )
      );

      await expect(
        client.createActionPolicy({
          data: {
            name: 'my-policy',
            description: 'my-policy description',
            destinations: [{ type: 'workflow', id: 'my-workflow' }],
            id: 'policy-id-conflict',
          },
        })
      ).rejects.toMatchObject({
        output: { statusCode: 409 },
      });

      expect(apiKeyService.markApiKeysForInvalidation).toHaveBeenCalledWith(['encoded-es-api-key']);
    });

    it('marks new API key for invalidation when create fails after key was created', async () => {
      mockSavedObjectsClient.create.mockRejectedValueOnce(new Error('storage error'));

      await expect(
        client.createActionPolicy({
          data: {
            name: 'my-policy',
            description: 'my-policy description',
            destinations: [{ type: 'workflow', id: 'my-workflow' }],
            id: 'policy-id-1',
          },
        })
      ).rejects.toThrow('storage error');

      expect(apiKeyService.markApiKeysForInvalidation).toHaveBeenCalledWith(['encoded-es-api-key']);
    });

    it("does not invalidate the caller's own API key when id already exists", async () => {
      apiKeyService.create.mockResolvedValueOnce({
        apiKey: 'caller-api-key',
        owner: 'test-user',
        createdByUser: true,
      });
      mockSavedObjectsClient.create.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createConflictError(
          ACTION_POLICY_SAVED_OBJECT_TYPE,
          'policy-id-conflict'
        )
      );

      await expect(
        client.createActionPolicy({
          data: {
            name: 'my-policy',
            description: 'my-policy description',
            destinations: [{ type: 'workflow', id: 'my-workflow' }],
            id: 'policy-id-conflict',
          },
        })
      ).rejects.toMatchObject({
        output: { statusCode: 409 },
      });

      expect(apiKeyService.markApiKeysForInvalidation).not.toHaveBeenCalled();
    });
  });

  describe('getActionPolicy', () => {
    const storedAttributes: ActionPolicySavedObjectAttributes = {
      name: 'test-policy',
      description: 'test-policy description',
      enabled: true,
      destinations: [{ type: 'workflow', id: 'test-workflow' }],
      apiKey: 'encrypted-api-key',
      apiKeyOwner: 'test-user',
      apiKeyCreatedByUser: false,
      createdBy: { profile_uid: 'elastic_profile_uid' },
      createdAt: '2025-01-01T00:00:00.000Z',
      updatedBy: { profile_uid: 'elastic_profile_uid' },
      updatedAt: '2025-01-01T00:00:00.000Z',
    };

    it('returns a action policy by id with auth.apiKey stripped', async () => {
      mockSavedObjectsClient.get.mockResolvedValueOnce({
        id: 'policy-id-get-1',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        attributes: storedAttributes,
        references: [],
        version: 'WzEsMV0=',
      });

      const res = await client.getActionPolicy({ id: 'policy-id-get-1' });

      expect(mockSavedObjectsClient.get).toHaveBeenCalledWith(
        ACTION_POLICY_SAVED_OBJECT_TYPE,
        'policy-id-get-1',
        undefined
      );
      expect(res.matcher).toBeUndefined();
      expect(res.grouping).toBeUndefined();
      expect(res.throttle).toBeUndefined();
      expect(res.snoozed_until).toBeUndefined();
    });

    it.each([
      ['an empty tags array and expression', { tags: [], expression: '' }],
      ['null sub-fields', { tags: null, expression: null }],
    ])('omits a matcher stored with %s', async (_, matcher) => {
      mockSavedObjectsClient.get.mockResolvedValueOnce({
        id: 'policy-id-get-empty-matcher',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        attributes: { ...storedAttributes, matcher } as ActionPolicySavedObjectAttributes,
        references: [],
        version: 'WzEsMV0=',
      });

      const res = await client.getActionPolicy({ id: 'policy-id-get-empty-matcher' });

      expect(res.matcher).toBeUndefined();
    });

    it('omits only the empty sub-field of a partially populated stored matcher', async () => {
      mockSavedObjectsClient.get.mockResolvedValueOnce({
        id: 'policy-id-get-partial-matcher',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        attributes: {
          ...storedAttributes,
          matcher: { tags: [], expression: 'severity: critical' },
        } as ActionPolicySavedObjectAttributes,
        references: [],
        version: 'WzEsMV0=',
      });

      const res = await client.getActionPolicy({ id: 'policy-id-get-partial-matcher' });

      expect(res.matcher).toEqual({ expression: 'severity: critical' });
    });

    it('throws 404 when action policy is not found', async () => {
      mockSavedObjectsClient.get.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createGenericNotFoundError(
          ACTION_POLICY_SAVED_OBJECT_TYPE,
          'policy-id-get-404'
        )
      );

      await expect(client.getActionPolicy({ id: 'policy-id-get-404' })).rejects.toMatchObject({
        output: { statusCode: 404 },
      });
    });

    it('heals pre-fix documents: reads throttle.interval as null for intervalless strategy', async () => {
      const existingAttributes: ActionPolicySavedObjectAttributes = {
        name: 'stale-policy',
        description: 'stale-policy description',
        enabled: true,
        destinations: [{ type: 'workflow', id: 'test-workflow' }],
        throttle: { strategy: 'on_status_change', interval: '5m' }, // stale pre-fix state
        apiKey: 'encrypted-api-key',
        apiKeyOwner: 'test-user',
        apiKeyCreatedByUser: false,
        createdBy: { profile_uid: 'elastic_profile_uid' },
        createdAt: '2025-01-01T00:00:00.000Z',
        updatedBy: { profile_uid: 'elastic_profile_uid' },
        updatedAt: '2025-01-01T00:00:00.000Z',
      };
      mockSavedObjectsClient.get.mockResolvedValueOnce({
        id: 'policy-id-get-stale',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        attributes: existingAttributes,
        references: [],
        version: 'WzEsMV0=',
      });

      const res = await client.getActionPolicy({ id: 'policy-id-get-stale' });

      expect(res.throttle).toEqual({ strategy: 'on_status_change' });
    });
  });

  describe('getActionPolicies', () => {
    it('returns action policies for multiple ids in input order', async () => {
      const firstAttributes: ActionPolicySavedObjectAttributes = {
        name: 'policy-two',
        description: 'policy-two description',
        enabled: true,
        destinations: [{ type: 'workflow', id: 'workflow-two' }],
        apiKey: 'secret-key-2',
        apiKeyOwner: 'user-2',
        apiKeyCreatedByUser: false,
        createdBy: { profile_uid: 'elastic_profile_uid' },
        createdAt: '2025-01-01T00:00:00.000Z',
        updatedBy: { profile_uid: 'elastic_profile_uid' },
        updatedAt: '2025-01-01T00:00:00.000Z',
      };
      const secondAttributes: ActionPolicySavedObjectAttributes = {
        name: 'policy-one',
        description: 'policy-one description',
        enabled: true,
        destinations: [{ type: 'workflow', id: 'workflow-one' }],
        apiKey: 'secret-key-1',
        apiKeyOwner: 'user-1',
        apiKeyCreatedByUser: false,
        createdBy: { profile_uid: 'elastic_profile_uid' },
        createdAt: '2025-01-01T00:00:00.000Z',
        updatedBy: { profile_uid: 'elastic_profile_uid' },
        updatedAt: '2025-01-01T00:00:00.000Z',
      };
      mockSavedObjectsClient.bulkGet.mockResolvedValueOnce({
        saved_objects: [
          {
            id: 'policy-id-get-2',
            type: ACTION_POLICY_SAVED_OBJECT_TYPE,
            attributes: firstAttributes,
            references: [],
            version: 'WzIsMV0=',
          },
          {
            id: 'policy-id-get-1',
            type: ACTION_POLICY_SAVED_OBJECT_TYPE,
            attributes: secondAttributes,
            references: [],
            version: 'WzEsMV0=',
          },
        ],
      });

      const res = await client.getActionPolicies({
        ids: ['policy-id-get-2', 'policy-id-get-1'],
      });

      expect(res).toHaveLength(2);
    });

    it('returns an empty array when ids are empty', async () => {
      const res = await client.getActionPolicies({ ids: [] });

      expect(res).toEqual([]);
    });

    it('ignores missing action policies and returns found policies', async () => {
      const firstAttributes: ActionPolicySavedObjectAttributes = {
        name: 'policy-found-one',
        description: 'policy-found-one description',
        enabled: true,
        destinations: [{ type: 'workflow', id: 'workflow-found-one' }],
        apiKey: 'key-1',
        apiKeyOwner: 'user-1',
        apiKeyCreatedByUser: false,
        createdBy: { profile_uid: 'elastic_profile_uid' },
        createdAt: '2025-01-01T00:00:00.000Z',
        updatedBy: { profile_uid: 'elastic_profile_uid' },
        updatedAt: '2025-01-01T00:00:00.000Z',
      };
      const thirdAttributes: ActionPolicySavedObjectAttributes = {
        name: 'policy-found-three',
        description: 'policy-found-three description',
        enabled: true,
        destinations: [{ type: 'workflow', id: 'workflow-found-three' }],
        apiKey: 'key-3',
        apiKeyOwner: 'user-3',
        apiKeyCreatedByUser: false,
        createdBy: { profile_uid: 'elastic_profile_uid' },
        createdAt: '2025-01-01T00:00:00.000Z',
        updatedBy: { profile_uid: 'elastic_profile_uid' },
        updatedAt: '2025-01-01T00:00:00.000Z',
      };
      mockSavedObjectsClient.bulkGet.mockResolvedValueOnce({
        saved_objects: [
          {
            id: 'policy-id-get-found-1',
            type: ACTION_POLICY_SAVED_OBJECT_TYPE,
            attributes: firstAttributes,
            references: [],
            version: 'WzEsMV0=',
          },
          {
            id: 'policy-id-get-missing',
            type: ACTION_POLICY_SAVED_OBJECT_TYPE,
            attributes: {} as ActionPolicySavedObjectAttributes,
            references: [],
            error: {
              statusCode: 404,
              error: 'Not Found',
              message: 'Saved object [action_policy/policy-id-get-missing] not found',
            },
          },
          {
            id: 'policy-id-get-found-3',
            type: ACTION_POLICY_SAVED_OBJECT_TYPE,
            attributes: thirdAttributes,
            references: [],
            version: 'WzMsMV0=',
          },
        ],
      });

      const res = await client.getActionPolicies({
        ids: ['policy-id-get-found-1', 'policy-id-get-missing', 'policy-id-get-found-3'],
      });

      expect(res).toHaveLength(2);
      expect(res[0].id).toBe('policy-id-get-found-1');
      expect(res[1].id).toBe('policy-id-get-found-3');
    });

    it('ignores documents with non-404 errors and returns valid documents', async () => {
      const validAttributes: ActionPolicySavedObjectAttributes = {
        name: 'policy-valid',
        description: 'policy-valid description',
        enabled: true,
        destinations: [{ type: 'workflow', id: 'workflow-valid' }],
        apiKey: 'valid-key',
        apiKeyOwner: 'valid-user',
        apiKeyCreatedByUser: false,
        createdBy: { profile_uid: 'elastic_profile_uid' },
        createdAt: '2025-01-01T00:00:00.000Z',
        updatedBy: { profile_uid: 'elastic_profile_uid' },
        updatedAt: '2025-01-01T00:00:00.000Z',
      };
      mockSavedObjectsClient.bulkGet.mockResolvedValueOnce({
        saved_objects: [
          {
            id: 'policy-id-valid',
            type: ACTION_POLICY_SAVED_OBJECT_TYPE,
            attributes: validAttributes,
            references: [],
            version: 'WzEsMV0=',
          },
          {
            id: 'policy-id-error-500',
            type: ACTION_POLICY_SAVED_OBJECT_TYPE,
            attributes: {} as ActionPolicySavedObjectAttributes,
            references: [],
            error: {
              statusCode: 500,
              error: 'Internal Server Error',
              message: 'Something went wrong',
            },
          },
        ],
      });

      const res = await client.getActionPolicies({
        ids: ['policy-id-valid', 'policy-id-error-500'],
      });

      expect(res).toHaveLength(1);
      expect(res[0].id).toBe('policy-id-valid');
    });
  });

  describe('findActionPolicies', () => {
    const makeFindResponse = (
      items: Array<{
        id: string;
        attributes: ActionPolicySavedObjectAttributes;
      }>,
      total?: number
    ) => ({
      saved_objects: items.map((item) => ({
        id: item.id,
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        attributes: item.attributes,
        references: [],
        score: 0,
      })),
      total: total ?? items.length,
      page: 1,
      per_page: 20,
      pit_id: undefined,
    });

    const policyAttributes: ActionPolicySavedObjectAttributes = {
      name: 'find-policy',
      description: 'find-policy description',
      enabled: true,
      destinations: [{ type: 'workflow', id: 'find-workflow' }],
      apiKey: 'secret-find-key',
      apiKeyOwner: 'find-user',
      apiKeyCreatedByUser: false,
      createdBy: { profile_uid: 'elastic_profile_uid' },
      createdAt: '2025-01-01T00:00:00.000Z',
      updatedBy: { profile_uid: 'elastic_profile_uid' },
      updatedAt: '2025-01-01T00:00:00.000Z',
    };

    it('returns items with auth.apiKey stripped', async () => {
      mockSavedObjectsClient.find.mockResolvedValueOnce(
        makeFindResponse([{ id: 'policy-find-1', attributes: policyAttributes }])
      );

      const res = await client.findActionPolicies();

      expect(res.items).toHaveLength(1);
      expect(res.items[0].matcher).toBeUndefined();
      expect(res.items[0].grouping).toBeUndefined();
      expect(res.items[0].throttle).toBeUndefined();
      expect(res.items[0].snoozed_until).toBeUndefined();
    });

    it('uses default pagination when no params provided', async () => {
      mockSavedObjectsClient.find.mockResolvedValueOnce(makeFindResponse([]));

      const res = await client.findActionPolicies();

      expect(mockSavedObjectsClient.find).toHaveBeenCalledWith(
        expect.objectContaining({
          type: ACTION_POLICY_SAVED_OBJECT_TYPE,
          page: 1,
          perPage: 20,
        })
      );
      expect(res.page).toBe(1);
      expect(res.perPage).toBe(20);
      expect(res.total).toBe(0);
      expect(res.items).toEqual([]);
    });

    it('passes custom pagination params', async () => {
      mockSavedObjectsClient.find.mockResolvedValueOnce(makeFindResponse([]));

      await client.findActionPolicies({ page: 3, perPage: 5 });

      expect(mockSavedObjectsClient.find).toHaveBeenCalledWith(
        expect.objectContaining({
          page: 3,
          perPage: 5,
        })
      );
    });

    it('forwards search parameter with search fields and AND operator', async () => {
      mockSavedObjectsClient.find.mockResolvedValueOnce(makeFindResponse([]));

      await client.findActionPolicies({ search: 'my-search' });

      expect(mockSavedObjectsClient.find).toHaveBeenCalledWith(
        expect.objectContaining({
          search: 'my\\-search*',
          searchFields: ['name', 'description'],
          defaultSearchOperator: 'AND',
        })
      );
    });

    it('escapes operators and appends prefix wildcard to each search token', async () => {
      mockSavedObjectsClient.find.mockResolvedValueOnce(makeFindResponse([]));

      await client.findActionPolicies({ search: 'memory-alert-rule' });

      expect(mockSavedObjectsClient.find).toHaveBeenCalledWith(
        expect.objectContaining({
          search: 'memory\\-alert\\-rule*',
          searchFields: ['name', 'description'],
          defaultSearchOperator: 'AND',
        })
      );
    });

    it('handles multi-word search by tokenizing and escaping each word', async () => {
      mockSavedObjectsClient.find.mockResolvedValueOnce(makeFindResponse([]));

      await client.findActionPolicies({ search: 'prod alerts' });

      expect(mockSavedObjectsClient.find).toHaveBeenCalledWith(
        expect.objectContaining({
          search: 'prod* alerts*',
          searchFields: ['name', 'description'],
          defaultSearchOperator: 'AND',
        })
      );
    });

    it('does not pass search fields when search is empty', async () => {
      mockSavedObjectsClient.find.mockResolvedValueOnce(makeFindResponse([]));

      await client.findActionPolicies({ search: '   ' });

      const callArgs = mockSavedObjectsClient.find.mock.calls[0][0];
      expect(callArgs).not.toHaveProperty('search');
      expect(callArgs).not.toHaveProperty('searchFields');
      expect(callArgs).not.toHaveProperty('defaultSearchOperator');
    });

    it('translates the API filter into a saved object KQL filter', async () => {
      mockSavedObjectsClient.find.mockResolvedValueOnce(makeFindResponse([]));

      await client.findActionPolicies({ filter: 'enabled: false AND name: "my policy"' });

      expect(mockSavedObjectsClient.find).toHaveBeenCalledWith(
        expect.objectContaining({
          filter: `(${ACTION_POLICY_SAVED_OBJECT_TYPE}.attributes.enabled: false AND ${ACTION_POLICY_SAVED_OBJECT_TYPE}.attributes.name: "my policy")`,
        })
      );
    });

    it('does not pass a filter when none is provided', async () => {
      mockSavedObjectsClient.find.mockResolvedValueOnce(makeFindResponse([]));

      await client.findActionPolicies();

      expect(mockSavedObjectsClient.find.mock.calls[0][0].filter).toBeUndefined();
    });

    it('rejects filters that reference unknown fields with INVALID_FILTER_FIELD', async () => {
      await expect(client.findActionPolicies({ filter: 'tags: "prod"' })).rejects.toMatchObject({
        isBoom: true,
        output: expect.objectContaining({ statusCode: 400 }),
        data: expect.objectContaining({ code: 'INVALID_FILTER_FIELD' }),
      });
      expect(mockSavedObjectsClient.find).not.toHaveBeenCalled();
    });

    it('maps sort field name to name.keyword', async () => {
      mockSavedObjectsClient.find.mockResolvedValueOnce(makeFindResponse([]));

      await client.findActionPolicies({ sortField: 'name', sortOrder: 'asc' });

      expect(mockSavedObjectsClient.find).toHaveBeenCalledWith(
        expect.objectContaining({
          sortField: 'name.keyword',
          sortOrder: 'asc',
        })
      );
    });

    it('maps sort field createdAt to the saved object root created_at', async () => {
      mockSavedObjectsClient.find.mockResolvedValueOnce(makeFindResponse([]));

      await client.findActionPolicies({ sortField: 'createdAt', sortOrder: 'desc' });

      expect(mockSavedObjectsClient.find).toHaveBeenCalledWith(
        expect.objectContaining({
          sortField: 'created_at',
          sortOrder: 'desc',
        })
      );
    });

    it('maps sort field updatedAt to the saved object root updated_at', async () => {
      mockSavedObjectsClient.find.mockResolvedValueOnce(makeFindResponse([]));

      await client.findActionPolicies({ sortField: 'updatedAt', sortOrder: 'asc' });

      expect(mockSavedObjectsClient.find).toHaveBeenCalledWith(
        expect.objectContaining({
          sortField: 'updated_at',
          sortOrder: 'asc',
        })
      );
    });

    it('returns multiple items with correct structure', async () => {
      const secondAttributes: ActionPolicySavedObjectAttributes = {
        ...policyAttributes,
        name: 'find-policy-2',
        apiKey: 'another-secret-key',
        apiKeyOwner: 'another-user',
        apiKeyCreatedByUser: true,
      };

      mockSavedObjectsClient.find.mockResolvedValueOnce(
        makeFindResponse(
          [
            { id: 'policy-find-1', attributes: policyAttributes },
            { id: 'policy-find-2', attributes: secondAttributes },
          ],
          2
        )
      );

      const res = await client.findActionPolicies();

      expect(res.items).toHaveLength(2);
      expect(res.total).toBe(2);

      expect(res.items[0].id).toBe('policy-find-1');
      expect(res.items[0].name).toBe('find-policy');
      expect(res.items[1].id).toBe('policy-find-2');
      expect(res.items[1].name).toBe('find-policy-2');
    });
  });

  describe('updateActionPolicy', () => {
    const storedByUpdate = () =>
      mockSavedObjectsClient.update.mock.calls[0][2] as ActionPolicySavedObjectAttributes;

    describe('leaf merging', () => {
      const storedAttributes: ActionPolicySavedObjectAttributes = {
        name: 'original-policy',
        description: 'original-policy description',
        enabled: true,
        destinations: [{ type: 'workflow', id: 'original-workflow' }],
        matcher: { tags: ['prod'], expression: 'event.severity: critical' },
        grouping: { mode: 'per_alert' },
        tags: null,
        throttle: { strategy: 'per_status_interval', interval: '1h' },
        snoozedUntil: null,
        apiKey: 'old-api-key',
        apiKeyOwner: 'old-user',
        apiKeyCreatedByUser: false,
        createdBy: { profile_uid: 'creator_profile_uid' },
        createdAt: '2024-12-01T00:00:00.000Z',
        updatedBy: { profile_uid: 'updater_profile_uid' },
        updatedAt: '2024-12-01T00:00:00.000Z',
      };

      beforeEach(() => {
        mockSavedObjectsClient.get.mockResolvedValueOnce({
          id: 'policy-leaf',
          type: ACTION_POLICY_SAVED_OBJECT_TYPE,
          references: [],
          version: 'WzEsMV0=',
          attributes: storedAttributes,
        });
        mockSavedObjectsClient.update.mockResolvedValueOnce({
          id: 'policy-leaf',
          type: ACTION_POLICY_SAVED_OBJECT_TYPE,
          attributes: {} as ActionPolicySavedObjectAttributes,
          references: [],
          version: 'WzIsMV0=',
        });
      });

      const patch = (data: UpdateActionPolicyData) =>
        client.updateActionPolicy({ data, id: 'policy-leaf' });

      it('sets one matcher leaf and keeps its sibling', async () => {
        const res = await patch({ matcher: { tags: ['staging'] } });

        expect(storedByUpdate().matcher).toEqual({
          tags: ['staging'],
          expression: 'event.severity: critical',
        });
        expect(res.matcher).toEqual({ tags: ['staging'], expression: 'event.severity: critical' });
      });

      it('clears one matcher leaf and keeps its sibling', async () => {
        const res = await patch({ matcher: { expression: null } });

        expect(storedByUpdate().matcher).toEqual({ tags: ['prod'] });
        expect(res.matcher).toEqual({ tags: ['prod'] });
      });

      it('clears the matcher when its last leaf goes', async () => {
        const res = await patch({ matcher: { tags: null, expression: null } });

        expect(storedByUpdate().matcher).toBeUndefined();
        expect(res.matcher).toBeUndefined();
      });

      it('replaces the throttle whole rather than merging its leaves', async () => {
        const res = await patch({ throttle: { strategy: 'per_status_interval', interval: '10m' } });

        expect(storedByUpdate().throttle).toEqual({
          strategy: 'per_status_interval',
          interval: '10m',
        });
        expect(res.throttle).toEqual({ strategy: 'per_status_interval', interval: '10m' });
      });

      it('replaces the throttle even when the new strategy has fewer keys', async () => {
        const res = await patch({ throttle: { strategy: 'every_time' } });

        expect(storedByUpdate().throttle).toStrictEqual({ strategy: 'every_time' });
        expect(res.throttle).toEqual({ strategy: 'every_time' });
      });

      it('replaces an array wholesale rather than merging its elements', async () => {
        const res = await patch({ destinations: [{ type: 'workflow', id: 'replacement' }] });

        expect(storedByUpdate().destinations).toEqual([{ type: 'workflow', id: 'replacement' }]);
        expect(res.destinations).toEqual([{ type: 'workflow', id: 'replacement' }]);
      });

      it('leaves untouched fields exactly as they were stored', async () => {
        await patch({ name: 'renamed' });

        const stored = storedByUpdate();

        expect(stored.name).toBe('renamed');
        expect(stored.matcher).toEqual(storedAttributes.matcher);
        expect(stored.throttle).toEqual(storedAttributes.throttle);
        expect(stored.grouping).toEqual(storedAttributes.grouping);
        expect(stored.enabled).toBe(true);
        expect(stored.createdAt).toBe('2024-12-01T00:00:00.000Z');
      });

      it('rejects a patch whose merged document breaks a cross-field invariant', async () => {
        // `time_interval` is aggregate-only, and the stored policy groups per alert.
        await expect(
          patch({ throttle: { strategy: 'time_interval', interval: '5m' } })
        ).rejects.toMatchObject({
          output: { statusCode: 400 },
          data: { code: ALERTING_ERROR_CODES.INVALID_ACTION_POLICY_DATA },
        });

        expect(mockSavedObjectsClient.update).not.toHaveBeenCalled();
      });
    });

    it('clears a field by dropping its key from the stored document', async () => {
      const existingAttributes: ActionPolicySavedObjectAttributes = {
        name: 'original-policy',
        description: 'original-policy description',
        enabled: true,
        destinations: [{ type: 'workflow', id: 'original-workflow' }],
        matcher: { expression: 'event.severity: critical' },
        grouping: { mode: 'per_field', fields: ['host.name'] },
        throttle: { interval: '1h' },
        apiKey: 'old-api-key',
        apiKeyOwner: 'old-user',
        apiKeyCreatedByUser: false,
        createdBy: { profile_uid: 'creator_profile_uid' },
        createdAt: '2024-12-01T00:00:00.000Z',
        updatedBy: { profile_uid: 'updater_profile_uid' },
        updatedAt: '2024-12-01T00:00:00.000Z',
      };
      mockSavedObjectsClient.get.mockResolvedValueOnce({
        id: 'policy-id-update-1',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        references: [],
        version: 'WzEsMV0=',
        attributes: existingAttributes,
      });
      mockSavedObjectsClient.update.mockResolvedValueOnce({
        id: 'policy-id-update-1',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        attributes: {} as ActionPolicySavedObjectAttributes,
        references: [],
        version: 'WzIsMV0=',
      });

      const res = await client.updateActionPolicy({
        data: {
          matcher: null,
          grouping: null,
          throttle: null,
        },
        id: 'policy-id-update-1',
      });

      expect(apiKeyService.create).toHaveBeenCalledWith('Action Policy: original-policy');
      expect(mockSavedObjectsClient.update).toHaveBeenCalledWith(
        ACTION_POLICY_SAVED_OBJECT_TYPE,
        'policy-id-update-1',
        expect.objectContaining({
          name: 'original-policy',
          description: 'original-policy description',
          destinations: [{ type: 'workflow', id: 'original-workflow' }],
        }),
        { version: 'WzEsMV0=', mergeAttributes: false }
      );
      const attributes = storedByUpdate();
      expect(attributes.matcher).toBeUndefined();
      expect(attributes.grouping).toBeUndefined();
      expect(attributes.throttle).toBeUndefined();
      expect(res.matcher).toBeUndefined();
      expect(res.grouping).toBeUndefined();
      expect(res.throttle).toBeUndefined();
      expect(res.snoozed_until).toBeUndefined();
    });

    it('leaves no interval on disk when switching to an intervalless strategy', async () => {
      const existingAttributes: ActionPolicySavedObjectAttributes = {
        name: 'transition-policy',
        description: 'transition-policy description',
        enabled: true,
        destinations: [{ type: 'workflow', id: 'wf-1' }],
        grouping: { mode: 'per_alert' },
        throttle: { strategy: 'per_status_interval', interval: '10m' },
        apiKey: 'old-api-key',
        apiKeyOwner: 'old-user',
        apiKeyCreatedByUser: false,
        createdBy: { profile_uid: 'creator_profile_uid' },
        createdAt: '2024-12-01T00:00:00.000Z',
        updatedBy: { profile_uid: 'updater_profile_uid' },
        updatedAt: '2024-12-01T00:00:00.000Z',
      };
      mockSavedObjectsClient.get.mockResolvedValueOnce({
        id: 'policy-id-update-1',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        references: [],
        version: 'WzEsMV0=',
        attributes: existingAttributes,
      });
      mockSavedObjectsClient.update.mockResolvedValueOnce({
        id: 'policy-id-update-1',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        attributes: {
          ...existingAttributes,
          throttle: { strategy: 'on_status_change' },
        },
        references: [],
        version: 'WzIsMV0=',
      });

      const res = await client.updateActionPolicy({
        data: { throttle: { strategy: 'on_status_change' } },
        id: 'policy-id-update-1',
      });

      expect(storedByUpdate().throttle).toStrictEqual({ strategy: 'on_status_change' });
      expect(res.throttle).toEqual({ strategy: 'on_status_change' });
    });

    it('preserves throttle.interval for interval-requiring strategies', async () => {
      const existingAttributes: ActionPolicySavedObjectAttributes = {
        name: 'keep-interval-policy',
        description: 'keep-interval-policy description',
        enabled: true,
        destinations: [{ type: 'workflow', id: 'wf-1' }],
        grouping: { mode: 'per_alert' },
        throttle: { strategy: 'on_status_change', interval: null },
        apiKey: 'old-api-key',
        apiKeyOwner: 'old-user',
        apiKeyCreatedByUser: false,
        createdBy: { profile_uid: 'creator_profile_uid' },
        createdAt: '2024-12-01T00:00:00.000Z',
        updatedBy: { profile_uid: 'updater_profile_uid' },
        updatedAt: '2024-12-01T00:00:00.000Z',
      };
      mockSavedObjectsClient.get.mockResolvedValueOnce({
        id: 'policy-id-update-1',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        references: [],
        version: 'WzEsMV0=',
        attributes: existingAttributes,
      });
      mockSavedObjectsClient.update.mockResolvedValueOnce({
        id: 'policy-id-update-1',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        attributes: {
          ...existingAttributes,
          throttle: { strategy: 'per_status_interval', interval: '5m' },
        },
        references: [],
        version: 'WzIsMV0=',
      });

      const res = await client.updateActionPolicy({
        data: { throttle: { strategy: 'per_status_interval', interval: '5m' } },
        id: 'policy-id-update-1',
      });

      expect(mockSavedObjectsClient.update).toHaveBeenCalledWith(
        ACTION_POLICY_SAVED_OBJECT_TYPE,
        'policy-id-update-1',
        expect.objectContaining({
          throttle: { strategy: 'per_status_interval', interval: '5m' },
        }),
        { version: 'WzEsMV0=', mergeAttributes: false }
      );
      expect(res.throttle).toEqual({ strategy: 'per_status_interval', interval: '5m' });
    });

    it('updates a action policy and rotates the API key', async () => {
      const existingAttributes: ActionPolicySavedObjectAttributes = {
        name: 'original-policy',
        description: 'original-policy description',
        enabled: true,
        destinations: [{ type: 'workflow', id: 'original-workflow' }],
        apiKey: 'old-api-key',
        apiKeyOwner: 'old-user',
        apiKeyCreatedByUser: false,
        createdBy: { profile_uid: 'creator_profile_uid' },
        createdAt: '2024-12-01T00:00:00.000Z',
        updatedBy: { profile_uid: 'updater_profile_uid' },
        updatedAt: '2024-12-01T00:00:00.000Z',
      };
      mockSavedObjectsClient.get.mockResolvedValueOnce({
        id: 'policy-id-update-1',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        references: [],
        version: 'WzEsMV0=',
        attributes: existingAttributes,
      });
      mockSavedObjectsClient.update.mockResolvedValueOnce({
        id: 'policy-id-update-1',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        attributes: {} as ActionPolicySavedObjectAttributes,
        references: [],
        version: 'WzIsMV0=',
      });

      const res = await client.updateActionPolicy({
        data: {
          name: 'updated-policy',
          destinations: [{ type: 'workflow', id: 'updated-workflow' }],
        },
        id: 'policy-id-update-1',
      });

      expect(apiKeyService.create).toHaveBeenCalledWith('Action Policy: updated-policy');

      expect(mockSavedObjectsClient.update).toHaveBeenCalledWith(
        ACTION_POLICY_SAVED_OBJECT_TYPE,
        'policy-id-update-1',
        expect.objectContaining({
          name: 'updated-policy',
          description: 'original-policy description',
          destinations: [{ type: 'workflow', id: 'updated-workflow' }],
          apiKey: 'encoded-es-api-key',
          apiKeyOwner: 'test-user',
          apiKeyCreatedByUser: false,
          updatedBy: { profile_uid: 'elastic_profile_uid' },
          updatedAt: '2025-01-01T00:00:00.000Z',
          createdBy: { profile_uid: 'creator_profile_uid' },
          createdAt: '2024-12-01T00:00:00.000Z',
        }),
        { version: 'WzEsMV0=', mergeAttributes: false }
      );

      expect(res).toEqual(
        expect.objectContaining({
          id: 'policy-id-update-1',
          name: 'updated-policy',
          description: 'original-policy description',
          destinations: [{ type: 'workflow', id: 'updated-workflow' }],
          updated_at: '2025-01-01T00:00:00.000Z',
        })
      );

      expect(apiKeyService.markApiKeysForInvalidation).toHaveBeenCalledWith(['old-api-key']);
    });

    it('logs POLICY_API_KEY_INVALIDATION_FAILED when fire-and-forget invalidation rejects', async () => {
      const existingAttributes: ActionPolicySavedObjectAttributes = {
        name: 'original-policy',
        description: 'original-policy description',
        enabled: true,
        destinations: [{ type: 'workflow', id: 'original-workflow' }],
        apiKey: 'old-api-key',
        apiKeyOwner: 'old-user',
        apiKeyCreatedByUser: false,
        createdBy: { profile_uid: 'creator_profile_uid' },
        createdAt: '2024-12-01T00:00:00.000Z',
        updatedBy: { profile_uid: 'updater_profile_uid' },
        updatedAt: '2024-12-01T00:00:00.000Z',
      };
      mockSavedObjectsClient.get.mockResolvedValueOnce({
        id: 'policy-id-update-1',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        references: [],
        version: 'WzEsMV0=',
        attributes: existingAttributes,
      });
      mockSavedObjectsClient.update.mockResolvedValueOnce({
        id: 'policy-id-update-1',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        attributes: {} as ActionPolicySavedObjectAttributes,
        references: [],
        version: 'WzIsMV0=',
      });
      apiKeyService.markApiKeysForInvalidation.mockRejectedValueOnce(
        new Error('queue write failed')
      );

      await client.updateActionPolicy({
        data: {
          name: 'updated-policy',
          destinations: [{ type: 'workflow', id: 'updated-workflow' }],
        },
        id: 'policy-id-update-1',
      });

      await Promise.resolve();

      expect(mockLogger.warn).toHaveBeenCalledWith(
        'Failed to mark superseded API key for invalidation',
        expect.objectContaining({
          labels: {
            code: ALERTING_LOG_CODES.POLICY_API_KEY_INVALIDATION_FAILED,
            policy_id: 'policy-id-update-1',
          },
        })
      );
    });

    it('logs POLICY_API_KEY_LOOKUP_FAILED when decrypting the old key fails', async () => {
      const existingAttributes: ActionPolicySavedObjectAttributes = {
        name: 'original-policy',
        description: 'original-policy description',
        enabled: true,
        destinations: [{ type: 'workflow', id: 'original-workflow' }],
        apiKey: 'old-api-key',
        apiKeyOwner: 'old-user',
        apiKeyCreatedByUser: false,
        createdBy: { profile_uid: 'creator_profile_uid' },
        createdAt: '2024-12-01T00:00:00.000Z',
        updatedBy: { profile_uid: 'updater_profile_uid' },
        updatedAt: '2024-12-01T00:00:00.000Z',
      };
      mockSavedObjectsClient.get.mockResolvedValueOnce({
        id: 'policy-id-update-decrypt-fail',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        references: [],
        version: 'WzEsMV0=',
        attributes: existingAttributes,
      });
      mockSavedObjectsClient.update.mockResolvedValueOnce({
        id: 'policy-id-update-decrypt-fail',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        attributes: {} as ActionPolicySavedObjectAttributes,
        references: [],
        version: 'WzIsMV0=',
      });
      const esoClient = mockEncryptedSavedObjects.getClient();
      (esoClient.getDecryptedAsInternalUser as jest.Mock).mockRejectedValueOnce(
        new Error('cannot decrypt')
      );

      await client.updateActionPolicy({
        data: {
          name: 'updated-policy',
          destinations: [{ type: 'workflow', id: 'updated-workflow' }],
        },
        id: 'policy-id-update-decrypt-fail',
      });

      expect(mockLogger.warn).toHaveBeenCalledWith(
        'Failed to decrypt action policy auth; skipping API key invalidation',
        expect.objectContaining({
          labels: {
            code: ALERTING_LOG_CODES.POLICY_API_KEY_LOOKUP_FAILED,
            policy_id: 'policy-id-update-decrypt-fail',
          },
        })
      );
      // New key still invalidated on success path only for old key; create always
      // produces a new key that is kept. Old key was never resolved, so no old
      // invalidation call for the previous credential.
      expect(apiKeyService.markApiKeysForInvalidation).not.toHaveBeenCalledWith(['old-api-key']);
    });

    it('preserves existing tags when tags is not provided in update', async () => {
      const existingAttributes: ActionPolicySavedObjectAttributes = {
        name: 'tagged-policy',
        description: 'a policy with tags',
        enabled: true,
        destinations: [{ type: 'workflow', id: 'wf-1' }],
        tags: ['production', 'critical'],
        apiKey: 'old-api-key',
        apiKeyOwner: 'old-user',
        apiKeyCreatedByUser: false,
        createdBy: { profile_uid: 'creator_profile_uid' },
        createdAt: '2024-12-01T00:00:00.000Z',
        updatedBy: { profile_uid: 'updater_profile_uid' },
        updatedAt: '2024-12-01T00:00:00.000Z',
      };
      mockSavedObjectsClient.get.mockResolvedValueOnce({
        id: 'policy-id-update-1',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        references: [],
        version: 'WzEsMV0=',
        attributes: existingAttributes,
      });
      mockSavedObjectsClient.update.mockResolvedValueOnce({
        id: 'policy-id-update-1',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        attributes: {} as ActionPolicySavedObjectAttributes,
        references: [],
        version: 'WzIsMV0=',
      });

      await client.updateActionPolicy({
        data: { name: 'renamed-policy' },
        id: 'policy-id-update-1',
      });

      expect(mockSavedObjectsClient.update).toHaveBeenCalledWith(
        ACTION_POLICY_SAVED_OBJECT_TYPE,
        'policy-id-update-1',
        expect.objectContaining({
          tags: ['production', 'critical'],
        }),
        expect.anything()
      );
    });

    it('does not call invalidation for old key when decrypted policy has createdByUser: true', async () => {
      const existingAttributes: ActionPolicySavedObjectAttributes = {
        name: 'original-policy',
        description: 'original-policy description',
        enabled: true,
        destinations: [{ type: 'workflow', id: 'original-workflow' }],
        apiKey: 'old-api-key',
        apiKeyOwner: 'old-user',
        apiKeyCreatedByUser: true,
        createdBy: { profile_uid: 'creator_profile_uid' },
        createdAt: '2024-12-01T00:00:00.000Z',
        updatedBy: { profile_uid: 'updater_profile_uid' },
        updatedAt: '2024-12-01T00:00:00.000Z',
      };
      mockSavedObjectsClient.get.mockResolvedValueOnce({
        id: 'policy-id-update-1',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        references: [],
        version: 'WzEsMV0=',
        attributes: existingAttributes,
      });
      mockSavedObjectsClient.update.mockResolvedValueOnce({
        id: 'policy-id-update-1',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        attributes: {} as ActionPolicySavedObjectAttributes,
        references: [],
        version: 'WzIsMV0=',
      });
      const esoClient = mockEncryptedSavedObjects.getClient();
      (esoClient.getDecryptedAsInternalUser as jest.Mock).mockResolvedValueOnce({
        id: 'policy-id-update-1',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        attributes: {
          apiKey: 'old-api-key',
          apiKeyCreatedByUser: true,
          apiKeyOwner: 'test-user',
        },
        references: [],
      });

      await client.updateActionPolicy({
        data: {
          name: 'updated-policy',
          destinations: [{ type: 'workflow', id: 'updated-workflow' }],
        },
        id: 'policy-id-update-1',
      });

      expect(apiKeyService.markApiKeysForInvalidation).not.toHaveBeenCalled();
    });

    it('when update throws, calls invalidation with the new (unused) key', async () => {
      const existingAttributes: ActionPolicySavedObjectAttributes = {
        name: 'original-policy',
        description: 'original-policy description',
        enabled: true,
        destinations: [{ type: 'workflow', id: 'original-workflow' }],
        apiKey: 'old-api-key',
        apiKeyOwner: 'old-user',
        apiKeyCreatedByUser: false,
        createdBy: { profile_uid: 'creator_profile_uid' },
        createdAt: '2024-12-01T00:00:00.000Z',
        updatedBy: { profile_uid: 'updater_profile_uid' },
        updatedAt: '2024-12-01T00:00:00.000Z',
      };
      mockSavedObjectsClient.get.mockResolvedValueOnce({
        id: 'policy-id-update-throw',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        references: [],
        version: 'WzEsMV0=',
        attributes: existingAttributes,
      });
      mockSavedObjectsClient.update.mockRejectedValueOnce(new Error('storage error'));
      const esoClient = mockEncryptedSavedObjects.getClient();
      (esoClient.getDecryptedAsInternalUser as jest.Mock).mockResolvedValueOnce({
        id: 'policy-id-update-throw',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        attributes: {
          apiKey: 'old-api-key',
          apiKeyCreatedByUser: false,
          apiKeyOwner: 'test-user',
        },
        references: [],
      });

      await expect(
        client.updateActionPolicy({
          data: {
            name: 'updated-policy',
            destinations: [{ type: 'workflow', id: 'updated-workflow' }],
          },
          id: 'policy-id-update-throw',
        })
      ).rejects.toThrow('storage error');

      expect(apiKeyService.markApiKeysForInvalidation).toHaveBeenCalledWith(['encoded-es-api-key']);
    });

    it("does not invalidate the caller's own API key when version is stale", async () => {
      apiKeyService.create.mockResolvedValueOnce({
        apiKey: 'caller-api-key',
        owner: 'test-user',
        createdByUser: true,
      });
      mockSavedObjectsClient.get.mockResolvedValueOnce({
        id: 'policy-id-update-1',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        references: [],
        version: 'WzEsMV0=',
        attributes: {
          name: 'original-policy',
          description: 'original-policy description',
          enabled: true,
          destinations: [{ type: 'workflow', id: 'original-workflow' }],
          apiKey: 'old-api-key',
          apiKeyOwner: 'old-user',
          apiKeyCreatedByUser: false,
          createdBy: { profile_uid: 'creator_profile_uid' },
          createdAt: '2024-12-01T00:00:00.000Z',
          updatedBy: { profile_uid: 'updater_profile_uid' },
          updatedAt: '2024-12-01T00:00:00.000Z',
        },
      });
      mockSavedObjectsClient.update.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createConflictError(
          ACTION_POLICY_SAVED_OBJECT_TYPE,
          'policy-id-update-1'
        )
      );

      await expect(
        client.updateActionPolicy({
          data: { name: 'updated-policy' },
          id: 'policy-id-update-1',
        })
      ).rejects.toMatchObject({
        output: { statusCode: 409 },
      });

      expect(apiKeyService.markApiKeysForInvalidation).not.toHaveBeenCalled();
    });

    it('does not call invalidation on success when decrypted policy has no apiKey', async () => {
      const existingAttributes: ActionPolicySavedObjectAttributes = {
        name: 'original-policy',
        description: 'original-policy description',
        enabled: true,
        destinations: [{ type: 'workflow', id: 'original-workflow' }],
        apiKeyOwner: 'old-user',
        apiKeyCreatedByUser: false,
        createdBy: { profile_uid: 'creator_profile_uid' },
        createdAt: '2024-12-01T00:00:00.000Z',
        updatedBy: { profile_uid: 'updater_profile_uid' },
        updatedAt: '2024-12-01T00:00:00.000Z',
      };
      mockSavedObjectsClient.get.mockResolvedValueOnce({
        id: 'policy-id-update-no-key',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        references: [],
        version: 'WzEsMV0=',
        attributes: existingAttributes,
      });
      mockSavedObjectsClient.update.mockResolvedValueOnce({
        id: 'policy-id-update-no-key',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        attributes: {} as ActionPolicySavedObjectAttributes,
        references: [],
        version: 'WzIsMV0=',
      });
      const esoClient = mockEncryptedSavedObjects.getClient();
      (esoClient.getDecryptedAsInternalUser as jest.Mock).mockResolvedValueOnce({
        id: 'policy-id-update-no-key',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        attributes: {
          apiKeyCreatedByUser: false,
          apiKeyOwner: 'test-user',
        },
        references: [],
      });

      await client.updateActionPolicy({
        data: {
          name: 'updated-policy',
          destinations: [{ type: 'workflow', id: 'updated-workflow' }],
        },
        id: 'policy-id-update-no-key',
      });

      expect(apiKeyService.markApiKeysForInvalidation).not.toHaveBeenCalled();
    });

    it('throws 400 when data is invalid', async () => {
      await expect(
        client.updateActionPolicy({
          data: { destinations: [] },
          id: 'policy-id-update-invalid',
        })
      ).rejects.toMatchObject({
        output: { statusCode: 400 },
      });

      expect(mockSavedObjectsClient.get).not.toHaveBeenCalled();
      expect(mockSavedObjectsClient.update).not.toHaveBeenCalled();
    });

    it('throws 404 when action policy is not found', async () => {
      mockSavedObjectsClient.get.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createGenericNotFoundError(
          ACTION_POLICY_SAVED_OBJECT_TYPE,
          'policy-id-update-404'
        )
      );

      await expect(
        client.updateActionPolicy({
          data: { destinations: [{ type: 'workflow', id: 'some-workflow' }] },
          id: 'policy-id-update-404',
        })
      ).rejects.toMatchObject({
        output: { statusCode: 404 },
      });
    });
  });

  describe('upsertActionPolicy', () => {
    const baseUpsertData = {
      name: 'upsert-policy',
      description: 'upsert-policy description',
      destinations: [{ type: 'workflow' as const, id: 'wf-upsert' }],
    };

    describe('create action policy (id does not exist)', () => {
      beforeEach(() => {
        mockSavedObjectsClient.get.mockRejectedValueOnce(
          SavedObjectsErrorHelpers.createGenericNotFoundError(
            ACTION_POLICY_SAVED_OBJECT_TYPE,
            'policy-id-upsert-new'
          )
        );
      });

      it('creates the policy with a fresh API key and audit fields', async () => {
        mockSavedObjectsClient.create.mockResolvedValueOnce({
          id: 'policy-id-upsert-new',
          type: ACTION_POLICY_SAVED_OBJECT_TYPE,
          attributes: {} as ActionPolicySavedObjectAttributes,
          references: [],
          version: 'WzEsMV0=',
        });

        const res = await client.upsertActionPolicy({
          id: 'policy-id-upsert-new',
          data: baseUpsertData,
        });

        expect(apiKeyService.create).toHaveBeenCalledWith('Action Policy: upsert-policy');
        expect(mockSavedObjectsClient.create).toHaveBeenCalledWith(
          ACTION_POLICY_SAVED_OBJECT_TYPE,
          expect.objectContaining({
            name: 'upsert-policy',
            enabled: true,
            apiKey: 'encoded-es-api-key',
            apiKeyOwner: 'test-user',
            apiKeyCreatedByUser: false,
            createdBy: { profile_uid: 'elastic_profile_uid' },
            createdAt: '2025-01-01T00:00:00.000Z',
            updatedBy: { profile_uid: 'elastic_profile_uid' },
            updatedAt: '2025-01-01T00:00:00.000Z',
          }),
          { id: 'policy-id-upsert-new', overwrite: false }
        );
        expect(res).toEqual({
          created: true,
          policy: expect.objectContaining({
            id: 'policy-id-upsert-new',
            name: 'upsert-policy',
            enabled: true,
          }),
        });
        expect(apiKeyService.markApiKeysForInvalidation).not.toHaveBeenCalled();
      });

      it('creates the policy disabled when the body sets enabled=false', async () => {
        mockSavedObjectsClient.create.mockResolvedValueOnce({
          id: 'policy-id-upsert-new',
          type: ACTION_POLICY_SAVED_OBJECT_TYPE,
          attributes: {} as ActionPolicySavedObjectAttributes,
          references: [],
          version: 'WzEsMV0=',
        });

        const res = await client.upsertActionPolicy({
          id: 'policy-id-upsert-new',
          data: { ...baseUpsertData, enabled: false },
        });

        expect(mockSavedObjectsClient.create).toHaveBeenCalledWith(
          ACTION_POLICY_SAVED_OBJECT_TYPE,
          expect.objectContaining({ enabled: false }),
          { id: 'policy-id-upsert-new', overwrite: false }
        );
        expect(res.policy.enabled).toBe(false);
      });

      it('creates the policy enabled when the body omits enabled', async () => {
        mockSavedObjectsClient.create.mockResolvedValueOnce({
          id: 'policy-id-upsert-new',
          type: ACTION_POLICY_SAVED_OBJECT_TYPE,
          attributes: {} as ActionPolicySavedObjectAttributes,
          references: [],
          version: 'WzEsMV0=',
        });

        const res = await client.upsertActionPolicy({
          id: 'policy-id-upsert-new',
          data: baseUpsertData,
        });

        expect(mockSavedObjectsClient.create).toHaveBeenCalledWith(
          ACTION_POLICY_SAVED_OBJECT_TYPE,
          expect.objectContaining({ enabled: true }),
          { id: 'policy-id-upsert-new', overwrite: false }
        );
        expect(res).toEqual({
          created: true,
          policy: expect.objectContaining({ id: 'policy-id-upsert-new', enabled: true }),
        });
      });

      it('invalidates the new API key and throws 409 when another caller wins the race', async () => {
        mockSavedObjectsClient.create.mockRejectedValueOnce(
          SavedObjectsErrorHelpers.createConflictError(
            ACTION_POLICY_SAVED_OBJECT_TYPE,
            'policy-id-upsert-new'
          )
        );

        await expect(
          client.upsertActionPolicy({ id: 'policy-id-upsert-new', data: baseUpsertData })
        ).rejects.toMatchObject({
          output: { statusCode: 409 },
        });

        expect(apiKeyService.markApiKeysForInvalidation).toHaveBeenCalledWith([
          'encoded-es-api-key',
        ]);
      });
    });

    describe('replace action policy (id exists)', () => {
      const existingAttributes: ActionPolicySavedObjectAttributes = {
        name: 'before',
        description: 'before description',
        enabled: false,
        destinations: [{ type: 'workflow', id: 'wf-before' }],
        matcher: { expression: 'env: production' },
        grouping: { mode: 'per_field', fields: ['host.name'] },
        snoozedUntil: '2099-01-01T00:00:00.000Z',
        apiKey: 'old-api-key',
        apiKeyOwner: 'old-user',
        apiKeyCreatedByUser: false,
        createdBy: { profile_uid: 'previous_creator_uid' },
        createdAt: '2024-06-01T00:00:00.000Z',
        updatedBy: { profile_uid: 'previous_updater_uid' },
        updatedAt: '2024-06-01T00:00:00.000Z',
      };

      beforeEach(() => {
        // upsertActionPolicy reads the existing policy twice — once for the
        // existence check and again to load the immutable/audit context — so
        // both `get` calls must resolve to the same SO.
        const existingDoc = {
          id: 'policy-id-update-1',
          type: ACTION_POLICY_SAVED_OBJECT_TYPE,
          references: [],
          version: 'WzEsMV0=',
          attributes: existingAttributes,
        };
        mockSavedObjectsClient.get
          .mockResolvedValueOnce(existingDoc)
          .mockResolvedValueOnce(existingDoc);
      });

      it('replaces create-schema fields, preserves audit + operational state, rotates the API key', async () => {
        mockSavedObjectsClient.update.mockResolvedValueOnce({
          id: 'policy-id-update-1',
          type: ACTION_POLICY_SAVED_OBJECT_TYPE,
          attributes: {} as ActionPolicySavedObjectAttributes,
          references: [],
          version: 'WzIsMV0=',
        });

        const res = await client.upsertActionPolicy({
          id: 'policy-id-update-1',
          data: {
            name: 'after',
            description: 'after description',
            destinations: baseUpsertData.destinations,
          },
        });

        expect(mockSavedObjectsClient.update).toHaveBeenCalledWith(
          ACTION_POLICY_SAVED_OBJECT_TYPE,
          'policy-id-update-1',
          expect.objectContaining({
            // Replaced fields take new values from the body.
            name: 'after',
            description: 'after description',
            destinations: [{ type: 'workflow', id: 'wf-upsert' }],
            // Operational state is preserved.
            enabled: false,
            snoozedUntil: '2099-01-01T00:00:00.000Z',
            // Audit metadata is preserved on the create side.
            createdBy: { profile_uid: 'previous_creator_uid' },
            createdAt: '2024-06-01T00:00:00.000Z',
            // Audit metadata advances on the update side.
            updatedBy: { profile_uid: 'elastic_profile_uid' },
            updatedAt: '2025-01-01T00:00:00.000Z',
            // API key is the freshly minted one.
            apiKey: 'encoded-es-api-key',
            apiKeyOwner: 'test-user',
            apiKeyCreatedByUser: false,
          }),
          { version: 'WzEsMV0=', mergeAttributes: false }
        );

        // Old key invalidated AFTER successful SO update.
        expect(apiKeyService.markApiKeysForInvalidation).toHaveBeenCalledWith(['old-api-key']);
        expect(res.created).toBe(false);
      });

      it('enables a disabled policy when the body sets enabled=true', async () => {
        mockSavedObjectsClient.update.mockResolvedValueOnce({
          id: 'policy-id-update-1',
          type: ACTION_POLICY_SAVED_OBJECT_TYPE,
          attributes: {} as ActionPolicySavedObjectAttributes,
          references: [],
          version: 'WzIsMV0=',
        });

        const res = await client.upsertActionPolicy({
          id: 'policy-id-update-1',
          data: { ...baseUpsertData, enabled: true },
        });

        expect(mockSavedObjectsClient.update).toHaveBeenCalledWith(
          ACTION_POLICY_SAVED_OBJECT_TYPE,
          'policy-id-update-1',
          expect.objectContaining({ enabled: true }),
          { version: 'WzEsMV0=', mergeAttributes: false }
        );
        expect(res.policy.enabled).toBe(true);
      });

      it('leaves a disabled policy disabled when the body omits enabled', async () => {
        mockSavedObjectsClient.update.mockResolvedValueOnce({
          id: 'policy-id-update-1',
          type: ACTION_POLICY_SAVED_OBJECT_TYPE,
          attributes: {} as ActionPolicySavedObjectAttributes,
          references: [],
          version: 'WzIsMV0=',
        });

        const res = await client.upsertActionPolicy({
          id: 'policy-id-update-1',
          data: baseUpsertData,
        });

        expect(mockSavedObjectsClient.update).toHaveBeenCalledWith(
          ACTION_POLICY_SAVED_OBJECT_TYPE,
          'policy-id-update-1',
          expect.objectContaining({ enabled: false }),
          { version: 'WzEsMV0=', mergeAttributes: false }
        );
        expect(res.policy.enabled).toBe(false);
      });

      it('leaves an enabled policy enabled', async () => {
        const enabledExistingDoc = {
          id: 'policy-id-update-enabled',
          type: ACTION_POLICY_SAVED_OBJECT_TYPE,
          references: [],
          version: 'WzEsMV0=',
          attributes: { ...existingAttributes, enabled: true },
        };
        mockSavedObjectsClient.get
          .mockReset()
          .mockResolvedValueOnce(enabledExistingDoc)
          .mockResolvedValueOnce(enabledExistingDoc);
        mockSavedObjectsClient.update.mockResolvedValueOnce({
          id: 'policy-id-update-enabled',
          type: ACTION_POLICY_SAVED_OBJECT_TYPE,
          attributes: {} as ActionPolicySavedObjectAttributes,
          references: [],
          version: 'WzIsMV0=',
        });

        const res = await client.upsertActionPolicy({
          id: 'policy-id-update-enabled',
          data: baseUpsertData,
        });

        expect(mockSavedObjectsClient.update).toHaveBeenCalledWith(
          ACTION_POLICY_SAVED_OBJECT_TYPE,
          'policy-id-update-enabled',
          expect.objectContaining({ enabled: true }),
          { version: 'WzEsMV0=', mergeAttributes: false }
        );
        expect(res.policy.enabled).toBe(true);
      });

      it('preserves the existing enabled value when the body omits enabled', async () => {
        mockSavedObjectsClient.update.mockResolvedValueOnce({
          id: 'policy-id-update-1',
          type: ACTION_POLICY_SAVED_OBJECT_TYPE,
          attributes: {} as ActionPolicySavedObjectAttributes,
          references: [],
          version: 'WzIsMV0=',
        });

        const res = await client.upsertActionPolicy({
          id: 'policy-id-update-1',
          data: baseUpsertData,
        });

        expect(mockSavedObjectsClient.update).toHaveBeenCalledWith(
          ACTION_POLICY_SAVED_OBJECT_TYPE,
          'policy-id-update-1',
          expect.objectContaining({ enabled: false }),
          { version: 'WzEsMV0=', mergeAttributes: false }
        );
        expect(res.policy.enabled).toBe(false);
      });

      it('invalidates the new API key and throws 409 when version is stale', async () => {
        mockSavedObjectsClient.update.mockRejectedValueOnce(
          SavedObjectsErrorHelpers.createConflictError(
            ACTION_POLICY_SAVED_OBJECT_TYPE,
            'policy-id-update-1'
          )
        );

        await expect(
          client.upsertActionPolicy({ id: 'policy-id-update-1', data: baseUpsertData })
        ).rejects.toMatchObject({
          output: { statusCode: 409 },
        });

        // The freshly minted key is invalidated, the old key is not (it's still in use).
        expect(apiKeyService.markApiKeysForInvalidation).toHaveBeenCalledWith([
          'encoded-es-api-key',
        ]);
        expect(apiKeyService.markApiKeysForInvalidation).not.toHaveBeenCalledWith(['old-api-key']);
      });

      it("does not invalidate the caller's own API key when version is stale", async () => {
        apiKeyService.create.mockResolvedValueOnce({
          apiKey: 'caller-api-key',
          owner: 'test-user',
          createdByUser: true,
        });
        mockSavedObjectsClient.update.mockRejectedValueOnce(
          SavedObjectsErrorHelpers.createConflictError(
            ACTION_POLICY_SAVED_OBJECT_TYPE,
            'policy-id-update-1'
          )
        );

        await expect(
          client.upsertActionPolicy({ id: 'policy-id-update-1', data: baseUpsertData })
        ).rejects.toMatchObject({
          output: { statusCode: 409 },
        });

        expect(apiKeyService.markApiKeysForInvalidation).not.toHaveBeenCalled();
      });
    });

    it('preserves stored tags through a PUT upsert', async () => {
      const existingDocWithTags = {
        id: 'policy-id-upsert-tags',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        references: [],
        version: 'WzEsMV0=',
        attributes: {
          name: 'tagged-policy',
          description: 'desc',
          enabled: true,
          destinations: [{ type: 'workflow', id: 'wf-1' }],
          tags: ['production', 'critical'],
          apiKey: 'old-api-key',
          apiKeyOwner: 'old-user',
          apiKeyCreatedByUser: false,
          createdBy: { profile_uid: 'creator_uid' },
          createdAt: '2024-01-01T00:00:00.000Z',
          updatedBy: { profile_uid: 'creator_uid' },
          updatedAt: '2024-01-01T00:00:00.000Z',
        } as ActionPolicySavedObjectAttributes,
      };
      mockSavedObjectsClient.get
        .mockResolvedValueOnce(existingDocWithTags)
        .mockResolvedValueOnce(existingDocWithTags);
      mockSavedObjectsClient.update.mockResolvedValueOnce({
        id: 'policy-id-upsert-tags',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        attributes: {} as ActionPolicySavedObjectAttributes,
        references: [],
        version: 'WzIsMV0=',
      });

      await client.upsertActionPolicy({
        id: 'policy-id-upsert-tags',
        data: {
          name: 'renamed-policy',
          description: 'new desc',
          destinations: [{ type: 'workflow', id: 'wf-1' }],
        },
      });

      expect(mockSavedObjectsClient.update).toHaveBeenCalledWith(
        ACTION_POLICY_SAVED_OBJECT_TYPE,
        'policy-id-upsert-tags',
        expect.objectContaining({
          tags: ['production', 'critical'],
        }),
        expect.anything()
      );
    });

    it('rethrows non-not-found errors from the existing-policy lookup', async () => {
      mockSavedObjectsClient.get.mockRejectedValueOnce(new Error('elasticsearch unavailable'));

      await expect(
        client.upsertActionPolicy({ id: 'policy-id-upsert-fatal', data: baseUpsertData })
      ).rejects.toThrow('elasticsearch unavailable');

      expect(apiKeyService.create).not.toHaveBeenCalled();
      expect(mockSavedObjectsClient.create).not.toHaveBeenCalled();
      expect(mockSavedObjectsClient.update).not.toHaveBeenCalled();
    });

    it('throws 400 when the body is invalid', async () => {
      await expect(
        client.upsertActionPolicy({
          id: 'policy-id-upsert-bad',
          data: { ...baseUpsertData, destinations: [] },
        })
      ).rejects.toMatchObject({
        output: { statusCode: 400 },
      });

      expect(mockSavedObjectsClient.get).not.toHaveBeenCalled();
      expect(apiKeyService.create).not.toHaveBeenCalled();
    });
  });

  describe('updateActionPolicyApiKey', () => {
    const existingAttributes: ActionPolicySavedObjectAttributes = {
      name: 'existing-policy',
      description: 'existing-policy description',
      enabled: true,
      destinations: [{ type: 'workflow', id: 'existing-workflow' }],
      apiKey: 'old-api-key',
      apiKeyOwner: 'old-user',
      apiKeyCreatedByUser: false,
      createdBy: { profile_uid: 'creator_profile_uid' },
      createdAt: '2024-12-01T00:00:00.000Z',
      updatedBy: { profile_uid: 'updater_profile_uid' },
      updatedAt: '2024-12-01T00:00:00.000Z',
    };

    /**
     * The key and the AAD it is bound to have to be written together, so rotation writes the whole
     * document: a partial update of either would leave the stored key undecryptable.
     */
    it('writes the whole document with the new key and invalidates the old one', async () => {
      mockSavedObjectsClient.get.mockResolvedValue({
        id: 'policy-id-update-key-1',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        references: [],
        version: 'WzEsMV0=',
        attributes: existingAttributes,
      });

      const result = await client.updateActionPolicyApiKey({ id: 'policy-id-update-key-1' });

      expect(result).toMatchObject({ id: 'policy-id-update-key-1', name: 'existing-policy' });
      expect(apiKeyService.create).toHaveBeenCalledWith('Action Policy: existing-policy');

      expect(mockSavedObjectsClient.update).toHaveBeenCalledWith(
        ACTION_POLICY_SAVED_OBJECT_TYPE,
        'policy-id-update-key-1',
        {
          ...existingAttributes,
          apiKey: 'encoded-es-api-key',
          apiKeyOwner: 'test-user',
          apiKeyCreatedByUser: false,
          updatedBy: { profile_uid: 'elastic_profile_uid' },
          updatedAt: '2025-01-01T00:00:00.000Z',
        },
        { version: 'WzEsMV0=', mergeAttributes: false }
      );

      expect(apiKeyService.markApiKeysForInvalidation).toHaveBeenCalledWith(['old-api-key']);
    });

    it('trims stored policy names when granting a replacement API key', async () => {
      mockSavedObjectsClient.get.mockResolvedValue({
        id: 'policy-id-update-key-trim',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        references: [],
        version: 'WzEsMV0=',
        attributes: { ...existingAttributes, name: 'existing-policy  ' },
      });

      await client.updateActionPolicyApiKey({ id: 'policy-id-update-key-trim' });

      expect(apiKeyService.create).toHaveBeenCalledWith('Action Policy: existing-policy');
    });

    it('does not invalidate old API key when createdByUser is true', async () => {
      mockSavedObjectsClient.get.mockResolvedValue({
        id: 'policy-id-update-key-user',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        references: [],
        version: 'WzEsMV0=',
        attributes: {
          ...existingAttributes,
          apiKey: 'user-created-key',
          apiKeyOwner: 'old-user',
          apiKeyCreatedByUser: true,
        },
      });

      await client.updateActionPolicyApiKey({ id: 'policy-id-update-key-user' });

      expect(apiKeyService.create).toHaveBeenCalled();
      expect(apiKeyService.markApiKeysForInvalidation).not.toHaveBeenCalled();
    });

    it('throws 404 when action policy is not found', async () => {
      mockSavedObjectsClient.get.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createGenericNotFoundError(
          ACTION_POLICY_SAVED_OBJECT_TYPE,
          'policy-id-not-found'
        )
      );

      await expect(
        client.updateActionPolicyApiKey({ id: 'policy-id-not-found' })
      ).rejects.toMatchObject({
        output: { statusCode: 404 },
      });

      expect(apiKeyService.create).not.toHaveBeenCalled();
    });

    it('invalidates new API key and throws when update fails', async () => {
      mockSavedObjectsClient.get.mockResolvedValueOnce({
        id: 'policy-id-update-key-1',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        references: [],
        version: 'WzEsMV0=',
        attributes: existingAttributes,
      });
      mockSavedObjectsClient.update.mockRejectedValueOnce(new Error('storage error'));

      await expect(
        client.updateActionPolicyApiKey({ id: 'policy-id-update-key-1' })
      ).rejects.toThrow('storage error');

      expect(apiKeyService.markApiKeysForInvalidation).toHaveBeenCalledWith(['encoded-es-api-key']);
    });

    it("does not invalidate the caller's own API key when update fails", async () => {
      apiKeyService.create.mockResolvedValueOnce({
        apiKey: 'caller-api-key',
        owner: 'test-user',
        createdByUser: true,
      });
      mockSavedObjectsClient.get.mockResolvedValueOnce({
        id: 'policy-id-update-key-1',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        references: [],
        version: 'WzEsMV0=',
        attributes: existingAttributes,
      });
      mockSavedObjectsClient.update.mockRejectedValueOnce(new Error('storage error'));

      await expect(
        client.updateActionPolicyApiKey({ id: 'policy-id-update-key-1' })
      ).rejects.toThrow('storage error');

      expect(apiKeyService.markApiKeysForInvalidation).not.toHaveBeenCalled();
    });

    it('throws 409 conflict when saved object version conflict occurs', async () => {
      mockSavedObjectsClient.get.mockResolvedValueOnce({
        id: 'policy-id-update-key-1',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        references: [],
        version: 'WzEsMV0=',
        attributes: existingAttributes,
      });
      mockSavedObjectsClient.update.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createConflictError(
          ACTION_POLICY_SAVED_OBJECT_TYPE,
          'policy-id-update-key-1'
        )
      );

      await expect(
        client.updateActionPolicyApiKey({ id: 'policy-id-update-key-1' })
      ).rejects.toMatchObject({
        output: { statusCode: 409 },
      });

      expect(apiKeyService.markApiKeysForInvalidation).toHaveBeenCalledWith(['encoded-es-api-key']);
    });
  });

  describe('enableActionPolicy', () => {
    const updatedAttributes: ActionPolicySavedObjectAttributes = {
      name: 'snoozed-policy',
      description: 'snoozed-policy description',
      enabled: true,
      destinations: [{ type: 'workflow', id: 'test-workflow' }],
      apiKey: 'some-key',
      apiKeyOwner: 'test-user',
      apiKeyCreatedByUser: false,
      createdBy: { profile_uid: 'elastic_profile_uid' },
      createdAt: '2024-12-01T00:00:00.000Z',
      updatedBy: { profile_uid: 'elastic_profile_uid' },
      updatedAt: '2025-01-01T00:00:00.000Z',
    };

    it('does a partial update then fetches the full policy', async () => {
      mockSavedObjectsClient.update.mockResolvedValueOnce({
        id: 'policy-id-enable',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        attributes: {} as ActionPolicySavedObjectAttributes,
        references: [],
        version: 'WzIsMV0=',
      });
      mockSavedObjectsClient.get.mockResolvedValueOnce({
        id: 'policy-id-enable',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        attributes: updatedAttributes,
        references: [],
        version: 'WzIsMV0=',
      });

      const res = await client.enableActionPolicy({ id: 'policy-id-enable' });

      expect(mockSavedObjectsClient.update).toHaveBeenCalledWith(
        ACTION_POLICY_SAVED_OBJECT_TYPE,
        'policy-id-enable',
        {
          enabled: true,
          updatedBy: { profile_uid: 'elastic_profile_uid' },
          updatedAt: '2025-01-01T00:00:00.000Z',
        }
      );

      expect(res.id).toBe('policy-id-enable');
    });

    it('throws 404 when policy is not found on follow-up get', async () => {
      mockSavedObjectsClient.update.mockResolvedValueOnce({
        id: 'policy-id-enable-404',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        attributes: {} as ActionPolicySavedObjectAttributes,
        references: [],
      });
      mockSavedObjectsClient.get.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createGenericNotFoundError(
          ACTION_POLICY_SAVED_OBJECT_TYPE,
          'policy-id-enable-404'
        )
      );

      await expect(client.enableActionPolicy({ id: 'policy-id-enable-404' })).rejects.toMatchObject(
        {
          output: { statusCode: 404 },
        }
      );
    });

    it('throws 404 when update rejects with NotFoundError', async () => {
      mockSavedObjectsClient.update.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createGenericNotFoundError(
          ACTION_POLICY_SAVED_OBJECT_TYPE,
          'policy-id-enable-update-404'
        )
      );

      await expect(
        client.enableActionPolicy({ id: 'policy-id-enable-update-404' })
      ).rejects.toMatchObject({
        output: { statusCode: 404 },
      });
    });

    it('throws 409 when update rejects with ConflictError', async () => {
      mockSavedObjectsClient.update.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createConflictError(
          ACTION_POLICY_SAVED_OBJECT_TYPE,
          'policy-id-enable-conflict'
        )
      );

      await expect(
        client.enableActionPolicy({ id: 'policy-id-enable-conflict' })
      ).rejects.toMatchObject({
        output: { statusCode: 409 },
      });
    });
  });

  describe('disableActionPolicy', () => {
    it('does a partial update with enabled=false', async () => {
      const updatedAttributes: ActionPolicySavedObjectAttributes = {
        name: 'active-policy',
        description: 'active-policy description',
        enabled: false,
        destinations: [{ type: 'workflow', id: 'test-workflow' }],
        apiKey: 'some-key',
        apiKeyOwner: 'test-user',
        apiKeyCreatedByUser: false,
        createdBy: { profile_uid: 'elastic_profile_uid' },
        createdAt: '2024-12-01T00:00:00.000Z',
        updatedBy: { profile_uid: 'elastic_profile_uid' },
        updatedAt: '2025-01-01T00:00:00.000Z',
      };
      mockSavedObjectsClient.update.mockResolvedValueOnce({
        id: 'policy-id-disable',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        attributes: {} as ActionPolicySavedObjectAttributes,
        references: [],
        version: 'WzIsMV0=',
      });
      mockSavedObjectsClient.get.mockResolvedValueOnce({
        id: 'policy-id-disable',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        attributes: updatedAttributes,
        references: [],
        version: 'WzIsMV0=',
      });

      const res = await client.disableActionPolicy({ id: 'policy-id-disable' });

      expect(mockSavedObjectsClient.update).toHaveBeenCalledWith(
        ACTION_POLICY_SAVED_OBJECT_TYPE,
        'policy-id-disable',
        {
          enabled: false,
          updatedBy: { profile_uid: 'elastic_profile_uid' },
          updatedAt: '2025-01-01T00:00:00.000Z',
        }
      );

      expect(res.id).toBe('policy-id-disable');
    });

    it('throws 404 when update rejects with NotFoundError', async () => {
      mockSavedObjectsClient.update.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createGenericNotFoundError(
          ACTION_POLICY_SAVED_OBJECT_TYPE,
          'policy-id-disable-404'
        )
      );

      await expect(
        client.disableActionPolicy({ id: 'policy-id-disable-404' })
      ).rejects.toMatchObject({
        output: { statusCode: 404 },
      });
    });
  });

  describe('snoozeActionPolicy', () => {
    it('does a partial update with snoozedUntil', async () => {
      const updatedAttributes: ActionPolicySavedObjectAttributes = {
        name: 'active-policy',
        description: 'active-policy description',
        enabled: true,
        destinations: [{ type: 'workflow', id: 'test-workflow' }],
        snoozedUntil: '2025-06-01T12:00:00.000Z',
        apiKey: 'some-key',
        apiKeyOwner: 'test-user',
        apiKeyCreatedByUser: false,
        createdBy: { profile_uid: 'elastic_profile_uid' },
        createdAt: '2024-12-01T00:00:00.000Z',
        updatedBy: { profile_uid: 'elastic_profile_uid' },
        updatedAt: '2025-01-01T00:00:00.000Z',
      };
      mockSavedObjectsClient.update.mockResolvedValueOnce({
        id: 'policy-id-snooze',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        attributes: {} as ActionPolicySavedObjectAttributes,
        references: [],
        version: 'WzIsMV0=',
      });
      mockSavedObjectsClient.get.mockResolvedValueOnce({
        id: 'policy-id-snooze',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        attributes: updatedAttributes,
        references: [],
        version: 'WzIsMV0=',
      });

      const res = await client.snoozeActionPolicy({
        id: 'policy-id-snooze',
        snoozedUntil: '2025-06-01T12:00:00.000Z',
      });

      expect(mockSavedObjectsClient.update).toHaveBeenCalledWith(
        ACTION_POLICY_SAVED_OBJECT_TYPE,
        'policy-id-snooze',
        {
          snoozedUntil: '2025-06-01T12:00:00.000Z',
          updatedBy: { profile_uid: 'elastic_profile_uid' },
          updatedAt: '2025-01-01T00:00:00.000Z',
        }
      );

      expect(res.id).toBe('policy-id-snooze');
    });

    it('throws 400 when snoozedUntil is not a valid ISO datetime', async () => {
      await expect(
        client.snoozeActionPolicy({
          id: 'policy-id-snooze',
          snoozedUntil: 'not-a-date',
        })
      ).rejects.toMatchObject({
        output: { statusCode: 400 },
      });

      expect(mockSavedObjectsClient.update).not.toHaveBeenCalled();
    });

    it('throws 404 when update rejects with NotFoundError', async () => {
      mockSavedObjectsClient.update.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createGenericNotFoundError(
          ACTION_POLICY_SAVED_OBJECT_TYPE,
          'policy-id-snooze-404'
        )
      );

      await expect(
        client.snoozeActionPolicy({
          id: 'policy-id-snooze-404',
          snoozedUntil: '2025-06-01T12:00:00.000Z',
        })
      ).rejects.toMatchObject({
        output: { statusCode: 404 },
      });
    });
  });

  describe('unsnoozeActionPolicy', () => {
    it('throws 404 when update rejects with NotFoundError', async () => {
      mockSavedObjectsClient.update.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createGenericNotFoundError(
          ACTION_POLICY_SAVED_OBJECT_TYPE,
          'policy-id-unsnooze-404'
        )
      );

      await expect(
        client.unsnoozeActionPolicy({ id: 'policy-id-unsnooze-404' })
      ).rejects.toMatchObject({
        output: { statusCode: 404 },
      });
    });
  });

  describe('bulkEnableActionPolicies', () => {
    it('issues a single bulkUpdate stamping enabled:true + audit metadata', async () => {
      mockSavedObjectsClient.bulkUpdate.mockResolvedValueOnce({
        saved_objects: [
          {
            id: 'policy-1',
            type: ACTION_POLICY_SAVED_OBJECT_TYPE,
            attributes: {},
            references: [],
            version: 'WzMsMV0=',
          },
          {
            id: 'policy-2',
            type: ACTION_POLICY_SAVED_OBJECT_TYPE,
            attributes: {},
            references: [],
            version: 'WzQsMV0=',
          },
        ],
      });

      const res = await client.bulkEnableActionPolicies({ ids: ['policy-1', 'policy-2'] });

      expect(mockSavedObjectsClient.bulkUpdate).toHaveBeenCalledTimes(1);
      expect(mockSavedObjectsClient.bulkUpdate).toHaveBeenCalledWith([
        {
          type: ACTION_POLICY_SAVED_OBJECT_TYPE,
          id: 'policy-1',
          attributes: {
            enabled: true,
            updatedBy: { profile_uid: 'elastic_profile_uid' },
            updatedAt: '2025-01-01T00:00:00.000Z',
          },
        },
        {
          type: ACTION_POLICY_SAVED_OBJECT_TYPE,
          id: 'policy-2',
          attributes: {
            enabled: true,
            updatedBy: { profile_uid: 'elastic_profile_uid' },
            updatedAt: '2025-01-01T00:00:00.000Z',
          },
        },
      ]);
      expect(res).toEqual({ affected_count: 2, errors: [] });
    });

    it('returns an empty result without touching the store for an empty id list', async () => {
      const res = await client.bulkEnableActionPolicies({ ids: [] });

      expect(mockSavedObjectsClient.bulkUpdate).not.toHaveBeenCalled();
      expect(res).toEqual({ affected_count: 0, errors: [] });
    });

    it('maps per-object SO failures to the canonical bulk-error shape', async () => {
      mockSavedObjectsClient.bulkUpdate.mockResolvedValueOnce({
        saved_objects: [
          {
            id: 'ok-policy',
            type: ACTION_POLICY_SAVED_OBJECT_TYPE,
            attributes: {},
            references: [],
            version: 'WzMsMV0=',
          },
          {
            id: 'missing-policy',
            type: ACTION_POLICY_SAVED_OBJECT_TYPE,
            attributes: {} as ActionPolicySavedObjectAttributes,
            references: [],
            error: {
              statusCode: 404,
              error: 'Not Found',
              message: 'Saved object [action_policy/missing-policy] not found',
            },
          },
        ],
      });

      const res = await client.bulkEnableActionPolicies({
        ids: ['ok-policy', 'missing-policy'],
      });

      expect(res.affected_count).toBe(1);
      expect(res.errors).toEqual([
        {
          id: 'missing-policy',
          error: {
            code: 'ACTION_POLICY_NOT_FOUND',
            message: 'Saved object [action_policy/missing-policy] not found',
          },
        },
      ]);
    });

    it('maps other per-object SO statuses to the code the single route returns', async () => {
      mockSavedObjectsClient.bulkUpdate.mockResolvedValueOnce({
        saved_objects: [
          {
            id: 'forbidden-policy',
            type: ACTION_POLICY_SAVED_OBJECT_TYPE,
            attributes: {} as ActionPolicySavedObjectAttributes,
            references: [],
            error: { statusCode: 403, error: 'Forbidden', message: 'Unable to update' },
          },
        ],
      });

      const res = await client.bulkEnableActionPolicies({ ids: ['forbidden-policy'] });

      expect(res.errors).toEqual([
        { id: 'forbidden-policy', error: { code: 'FORBIDDEN', message: 'Unable to update' } },
      ]);
    });
  });

  describe('bulkDisableActionPolicies', () => {
    it('issues a single bulkUpdate stamping enabled:false + audit metadata', async () => {
      mockSavedObjectsClient.bulkUpdate.mockResolvedValueOnce({
        saved_objects: [
          {
            id: 'policy-1',
            type: ACTION_POLICY_SAVED_OBJECT_TYPE,
            attributes: {},
            references: [],
            version: 'WzMsMV0=',
          },
        ],
      });

      const res = await client.bulkDisableActionPolicies({ ids: ['policy-1'] });

      expect(mockSavedObjectsClient.bulkUpdate).toHaveBeenCalledWith([
        {
          type: ACTION_POLICY_SAVED_OBJECT_TYPE,
          id: 'policy-1',
          attributes: {
            enabled: false,
            updatedBy: { profile_uid: 'elastic_profile_uid' },
            updatedAt: '2025-01-01T00:00:00.000Z',
          },
        },
      ]);
      expect(res).toEqual({ affected_count: 1, errors: [] });
    });
  });

  describe('bulkSnoozeActionPolicies', () => {
    it('issues a single bulkUpdate stamping snoozedUntil + audit metadata', async () => {
      mockSavedObjectsClient.bulkUpdate.mockResolvedValueOnce({
        saved_objects: [
          {
            id: 'policy-1',
            type: ACTION_POLICY_SAVED_OBJECT_TYPE,
            attributes: {},
            references: [],
            version: 'WzMsMV0=',
          },
        ],
      });

      const res = await client.bulkSnoozeActionPolicies({
        ids: ['policy-1'],
        snoozedUntil: '2025-06-01T12:00:00.000Z',
      });

      expect(mockSavedObjectsClient.bulkUpdate).toHaveBeenCalledWith([
        {
          type: ACTION_POLICY_SAVED_OBJECT_TYPE,
          id: 'policy-1',
          attributes: {
            snoozedUntil: '2025-06-01T12:00:00.000Z',
            updatedBy: { profile_uid: 'elastic_profile_uid' },
            updatedAt: '2025-01-01T00:00:00.000Z',
          },
        },
      ]);
      expect(res).toEqual({ affected_count: 1, errors: [] });
    });

    it('rejects an invalid snoozedUntil before touching the store', async () => {
      await expect(
        client.bulkSnoozeActionPolicies({ ids: ['policy-1'], snoozedUntil: 'not-a-date' })
      ).rejects.toMatchObject({ output: { statusCode: 400 } });

      expect(mockSavedObjectsClient.bulkUpdate).not.toHaveBeenCalled();
    });
  });

  describe('bulkUnsnoozeActionPolicies', () => {
    it('issues a single bulkUpdate stamping snoozedUntil:null + audit metadata', async () => {
      mockSavedObjectsClient.bulkUpdate.mockResolvedValueOnce({
        saved_objects: [
          {
            id: 'policy-1',
            type: ACTION_POLICY_SAVED_OBJECT_TYPE,
            attributes: {},
            references: [],
            version: 'WzMsMV0=',
          },
        ],
      });

      const res = await client.bulkUnsnoozeActionPolicies({ ids: ['policy-1'] });

      expect(mockSavedObjectsClient.bulkUpdate).toHaveBeenCalledWith([
        {
          type: ACTION_POLICY_SAVED_OBJECT_TYPE,
          id: 'policy-1',
          attributes: {
            snoozedUntil: null,
            updatedBy: { profile_uid: 'elastic_profile_uid' },
            updatedAt: '2025-01-01T00:00:00.000Z',
          },
        },
      ]);
      expect(res).toEqual({ affected_count: 1, errors: [] });
    });
  });

  describe('bulkDeleteActionPolicies', () => {
    it('returns an empty result without touching the store for an empty id list', async () => {
      const res = await client.bulkDeleteActionPolicies({ ids: [] });

      expect(mockSavedObjectsClient.bulkDelete).not.toHaveBeenCalled();
      expect(res).toEqual({ affected_count: 0, errors: [] });
    });

    it('issues a single bulkDelete and reports affected_count', async () => {
      mockSavedObjectsClient.bulkDelete.mockResolvedValueOnce({
        statuses: [
          { id: 'policy-1', type: ACTION_POLICY_SAVED_OBJECT_TYPE, success: true },
          { id: 'policy-2', type: ACTION_POLICY_SAVED_OBJECT_TYPE, success: true },
        ],
      });

      const res = await client.bulkDeleteActionPolicies({ ids: ['policy-1', 'policy-2'] });

      expect(mockSavedObjectsClient.bulkDelete).toHaveBeenCalledTimes(1);
      expect(mockSavedObjectsClient.bulkDelete).toHaveBeenCalledWith([
        { type: ACTION_POLICY_SAVED_OBJECT_TYPE, id: 'policy-1' },
        { type: ACTION_POLICY_SAVED_OBJECT_TYPE, id: 'policy-2' },
      ]);
      expect(res).toEqual({ affected_count: 2, errors: [] });
    });

    it('maps per-object SO failures to the canonical bulk-error shape', async () => {
      mockSavedObjectsClient.bulkDelete.mockResolvedValueOnce({
        statuses: [
          {
            id: 'policy-2',
            type: ACTION_POLICY_SAVED_OBJECT_TYPE,
            success: false,
            error: { statusCode: 404, error: 'Not Found', message: 'Not found' },
          },
        ],
      });

      const res = await client.bulkDeleteActionPolicies({ ids: ['policy-2'] });

      expect(res.affected_count).toBe(0);
      expect(res.errors).toEqual([
        { id: 'policy-2', error: { code: 'ACTION_POLICY_NOT_FOUND', message: 'Not found' } },
      ]);
    });

    /**
     * Wires the PIT finder to return a decrypted auth block per id so the
     * bulk-delete path has keys to queue for invalidation.
     */
    const mockDecryptedAuthFor = (
      policies: Array<{ id: string; apiKey: string; createdByUser?: boolean }>
    ) => {
      const esoClient = mockEncryptedSavedObjects.getClient();
      (esoClient.createPointInTimeFinderDecryptedAsInternalUser as jest.Mock).mockResolvedValueOnce(
        {
          async *find() {
            yield {
              saved_objects: policies.map(({ id, apiKey, createdByUser = false }) => ({
                id,
                type: ACTION_POLICY_SAVED_OBJECT_TYPE,
                attributes: {
                  apiKey,
                  apiKeyCreatedByUser: createdByUser,
                  apiKeyOwner: 'test-user',
                },
                references: [],
              })),
            };
          },
          close: jest.fn(),
        }
      );
    };

    it('invalidates API keys for bulk-deleted policies in a single batched call', async () => {
      mockDecryptedAuthFor([
        { id: 'policy-del-1', apiKey: 'key-1' },
        { id: 'policy-del-2', apiKey: 'key-2' },
      ]);
      mockSavedObjectsClient.bulkDelete.mockResolvedValueOnce({
        statuses: [
          { id: 'policy-del-1', type: ACTION_POLICY_SAVED_OBJECT_TYPE, success: true },
          { id: 'policy-del-2', type: ACTION_POLICY_SAVED_OBJECT_TYPE, success: true },
        ],
      });

      const res = await client.bulkDeleteActionPolicies({
        ids: ['policy-del-1', 'policy-del-2'],
      });

      expect(res).toEqual({ affected_count: 2, errors: [] });
      expect(apiKeyService.markApiKeysForInvalidation).toHaveBeenCalledTimes(1);
      expect(apiKeyService.markApiKeysForInvalidation).toHaveBeenCalledWith(['key-1', 'key-2']);
    });

    it('queues API keys for invalidation before deleting the saved objects', async () => {
      mockDecryptedAuthFor([{ id: 'policy-del-order', apiKey: 'key-order' }]);
      mockSavedObjectsClient.bulkDelete.mockResolvedValueOnce({
        statuses: [
          { id: 'policy-del-order', type: ACTION_POLICY_SAVED_OBJECT_TYPE, success: true },
        ],
      });

      await client.bulkDeleteActionPolicies({ ids: ['policy-del-order'] });

      const invalidationOrder =
        apiKeyService.markApiKeysForInvalidation.mock.invocationCallOrder[0];
      const deleteOrder = mockSavedObjectsClient.bulkDelete.mock.invocationCallOrder[0];
      expect(invalidationOrder).toBeLessThan(deleteOrder);
    });

    it('leaves a policy in place when its API key cannot be queued for invalidation', async () => {
      mockDecryptedAuthFor([
        { id: 'policy-del-ok', apiKey: 'key-ok' },
        { id: 'policy-del-stuck', apiKey: 'key-stuck' },
      ]);
      apiKeyService.markApiKeysForInvalidation.mockResolvedValueOnce([
        { success: true },
        { success: false, message: 'index is read-only' },
      ]);
      mockSavedObjectsClient.bulkDelete.mockResolvedValueOnce({
        statuses: [{ id: 'policy-del-ok', type: ACTION_POLICY_SAVED_OBJECT_TYPE, success: true }],
      });

      const res = await client.bulkDeleteActionPolicies({
        ids: ['policy-del-ok', 'policy-del-stuck'],
      });

      // The blocked policy never reaches the delete phase, so its still-valid
      // API key keeps a saved object referencing it.
      expect(mockSavedObjectsClient.bulkDelete).toHaveBeenCalledWith([
        { type: ACTION_POLICY_SAVED_OBJECT_TYPE, id: 'policy-del-ok' },
      ]);
      expect(res.affected_count).toBe(1);
      expect(res.errors).toEqual([
        {
          id: 'policy-del-stuck',
          error: {
            code: 'API_KEY_INVALIDATION_FAILED',
            message:
              'Action policy with id "policy-del-stuck" was not deleted because its API key could not be queued for invalidation: index is read-only',
          },
        },
      ]);
      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.stringContaining('Skipped deleting action policy(ies) [policy-del-stuck]'),
        expect.objectContaining({
          labels: {
            code: ALERTING_LOG_CODES.ACTION_POLICY_DELETE_BLOCKED_BY_API_KEY_INVALIDATION,
          },
        })
      );
    });

    it('skips the delete round-trip entirely when every invalidation fails', async () => {
      mockDecryptedAuthFor([{ id: 'policy-del-stuck', apiKey: 'key-stuck' }]);
      apiKeyService.markApiKeysForInvalidation.mockResolvedValueOnce([
        { success: false, message: 'index is read-only' },
      ]);

      const res = await client.bulkDeleteActionPolicies({ ids: ['policy-del-stuck'] });

      expect(mockSavedObjectsClient.bulkDelete).not.toHaveBeenCalled();
      expect(res.affected_count).toBe(0);
      expect(res.errors).toHaveLength(1);
    });

    it('logs divergence when keys were queued but the delete failed', async () => {
      mockDecryptedAuthFor([{ id: 'policy-del-diverged', apiKey: 'key-diverged' }]);
      mockSavedObjectsClient.bulkDelete.mockResolvedValueOnce({
        statuses: [
          {
            id: 'policy-del-diverged',
            type: ACTION_POLICY_SAVED_OBJECT_TYPE,
            success: false,
            error: { statusCode: 409, error: 'Conflict', message: 'version conflict' },
          },
        ],
      });

      const res = await client.bulkDeleteActionPolicies({ ids: ['policy-del-diverged'] });

      expect(res.affected_count).toBe(0);
      expect(res.errors).toEqual([
        {
          id: 'policy-del-diverged',
          error: { code: 'ACTION_POLICY_VERSION_CONFLICT', message: 'version conflict' },
        },
      ]);
      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.stringContaining(
          'Queued API key(s) for action policy(ies) [policy-del-diverged] for invalidation but failed to delete them'
        ),
        expect.objectContaining({
          labels: { code: ALERTING_LOG_CODES.ACTION_POLICY_API_KEY_INVALIDATION_DIVERGED },
        })
      );
    });

    it('does not log divergence when the delete succeeds', async () => {
      mockDecryptedAuthFor([{ id: 'policy-del-clean', apiKey: 'key-clean' }]);
      mockSavedObjectsClient.bulkDelete.mockResolvedValueOnce({
        statuses: [
          { id: 'policy-del-clean', type: ACTION_POLICY_SAVED_OBJECT_TYPE, success: true },
        ],
      });

      await client.bulkDeleteActionPolicies({ ids: ['policy-del-clean'] });

      expect(mockLogger.error).not.toHaveBeenCalled();
    });

    it('skips API key invalidation for bulk-deleted policies with createdByUser: true', async () => {
      mockDecryptedAuthFor([{ id: 'policy-del-user', apiKey: 'user-key', createdByUser: true }]);
      mockSavedObjectsClient.bulkDelete.mockResolvedValueOnce({
        statuses: [{ id: 'policy-del-user', type: ACTION_POLICY_SAVED_OBJECT_TYPE, success: true }],
      });

      const res = await client.bulkDeleteActionPolicies({ ids: ['policy-del-user'] });

      expect(res).toEqual({ affected_count: 1, errors: [] });
      expect(apiKeyService.markApiKeysForInvalidation).not.toHaveBeenCalled();
    });

    it('does not throw when PIT finder fails during bulk delete', async () => {
      const esoClient = mockEncryptedSavedObjects.getClient();
      (esoClient.createPointInTimeFinderDecryptedAsInternalUser as jest.Mock).mockRejectedValueOnce(
        new Error('decryption failure')
      );
      mockSavedObjectsClient.bulkDelete.mockResolvedValueOnce({
        statuses: [{ id: 'policy-del-err', type: ACTION_POLICY_SAVED_OBJECT_TYPE, success: true }],
      });

      const res = await client.bulkDeleteActionPolicies({ ids: ['policy-del-err'] });

      expect(res).toEqual({ affected_count: 1, errors: [] });
      expect(apiKeyService.markApiKeysForInvalidation).not.toHaveBeenCalled();
      expect(mockLogger.warn).toHaveBeenCalledWith(
        'Failed to decrypt action policy auth; skipping API key invalidation',
        expect.objectContaining({
          labels: { code: ALERTING_LOG_CODES.POLICY_API_KEY_LOOKUP_FAILED },
        })
      );
    });
  });

  describe('bulkUpdateActionPoliciesApiKey', () => {
    const existingAttributes: ActionPolicySavedObjectAttributes = {
      name: 'existing-policy',
      description: 'existing-policy description',
      enabled: true,
      destinations: [{ type: 'workflow', id: 'existing-workflow' }],
      apiKey: 'old-api-key',
      apiKeyOwner: 'old-user',
      apiKeyCreatedByUser: false,
      createdBy: { profile_uid: 'creator_profile_uid' },
      createdAt: '2024-12-01T00:00:00.000Z',
      updatedBy: { profile_uid: 'updater_profile_uid' },
      updatedAt: '2024-12-01T00:00:00.000Z',
    };

    it('rotates the API key for every id and reports affected_count', async () => {
      mockSavedObjectsClient.get.mockResolvedValue({
        id: 'policy-1',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        references: [],
        version: 'WzEsMV0=',
        attributes: existingAttributes,
      });

      const res = await client.bulkUpdateActionPoliciesApiKey({ ids: ['policy-1', 'policy-2'] });

      expect(mockSavedObjectsClient.update).toHaveBeenCalledTimes(2);
      expect(res).toEqual({ affected_count: 2, errors: [] });
    });

    it('collects a per-item error when a single rotation fails and keeps going', async () => {
      mockSavedObjectsClient.get
        .mockResolvedValueOnce({
          id: 'policy-ok',
          type: ACTION_POLICY_SAVED_OBJECT_TYPE,
          references: [],
          version: 'WzEsMV0=',
          attributes: existingAttributes,
        })
        .mockRejectedValueOnce(
          SavedObjectsErrorHelpers.createGenericNotFoundError(
            ACTION_POLICY_SAVED_OBJECT_TYPE,
            'policy-missing'
          )
        );

      const res = await client.bulkUpdateActionPoliciesApiKey({
        ids: ['policy-ok', 'policy-missing'],
      });

      expect(res.affected_count).toBe(1);
      expect(res.errors).toHaveLength(1);
      expect(res.errors[0].id).toBe('policy-missing');
      expect(res.errors[0].error.code).toBe('ACTION_POLICY_NOT_FOUND');
    });

    it('keeps the domain error code of a failed rotation', async () => {
      mockSavedObjectsClient.get.mockResolvedValue({
        id: 'policy-1',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        references: [],
        version: 'WzEsMV0=',
        attributes: existingAttributes,
      });
      apiKeyService.create.mockRejectedValueOnce(
        Boom.badRequest('Cloud API keys are not supported', {
          code: ALERTING_ERROR_CODES.ACTION_POLICY_CLOUD_API_KEY_NOT_SUPPORTED,
        })
      );

      const res = await client.bulkUpdateActionPoliciesApiKey({ ids: ['policy-1'] });

      expect(res).toEqual({
        affected_count: 0,
        errors: [
          {
            id: 'policy-1',
            error: {
              code: ALERTING_ERROR_CODES.ACTION_POLICY_CLOUD_API_KEY_NOT_SUPPORTED,
              message: 'Cloud API keys are not supported',
            },
          },
        ],
      });
    });

    it('keeps the details of a failed rotation', async () => {
      mockSavedObjectsClient.get.mockResolvedValue({
        id: 'policy-1',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        references: [],
        version: 'WzEsMV0=',
        attributes: existingAttributes,
      });
      apiKeyService.create.mockRejectedValueOnce(
        Boom.forbidden('Unable to create API key', { details: { reason: 'missing privileges' } })
      );

      const res = await client.bulkUpdateActionPoliciesApiKey({ ids: ['policy-1'] });

      expect(res.errors).toMatchObject([
        {
          id: 'policy-1',
          error: { code: 'FORBIDDEN', details: { reason: 'missing privileges' } },
        },
      ]);
    });

    it('rotates keys concurrently instead of one-at-a-time', async () => {
      mockSavedObjectsClient.get.mockResolvedValue({
        id: 'policy',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        references: [],
        version: 'WzEsMV0=',
        attributes: existingAttributes,
      });

      const ids = ['policy-1', 'policy-2', 'policy-3'];
      let inFlight = 0;

      // Every rotation parks on this shared gate until the test releases it, so
      // they all stay in flight at once. `allInFlight` resolves only when the
      // last rotation reaches the gate — which can only happen if they run
      // concurrently. A sequential loop keeps `inFlight` at 1, never resolves
      // `allInFlight`, and times the test out.
      let releaseAll: () => void = () => {};
      const gate = new Promise<void>((resolve) => {
        releaseAll = resolve;
      });

      let markAllInFlight: () => void = () => {};
      const allInFlight = new Promise<void>((resolve) => {
        markAllInFlight = resolve;
      });

      apiKeyService.create.mockImplementation(async () => {
        inFlight += 1;
        if (inFlight === ids.length) {
          markAllInFlight();
        }
        await gate;
        return { apiKey: 'encoded-es-api-key', owner: 'test-user', createdByUser: false };
      });

      const resultPromise = client.bulkUpdateActionPoliciesApiKey({ ids });

      await allInFlight;

      // All rotations reached key creation before any of them completed.
      expect(apiKeyService.create).toHaveBeenCalledTimes(ids.length);

      releaseAll();

      expect(await resultPromise).toEqual({ affected_count: 3, errors: [] });
    });
  });

  describe('deleteActionPolicy', () => {
    it('deletes a action policy successfully', async () => {
      const existingAttributes: ActionPolicySavedObjectAttributes = {
        name: 'policy-to-delete',
        description: 'policy-to-delete description',
        enabled: true,
        destinations: [{ type: 'workflow', id: 'workflow-to-delete' }],
        apiKey: 'some-key',
        apiKeyOwner: 'test-user',
        apiKeyCreatedByUser: false,
        createdBy: { profile_uid: 'elastic_profile_uid' },
        createdAt: '2025-01-01T00:00:00.000Z',
        updatedBy: { profile_uid: 'elastic_profile_uid' },
        updatedAt: '2025-01-01T00:00:00.000Z',
      };
      mockSavedObjectsClient.get.mockResolvedValueOnce({
        id: 'policy-id-del-1',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        references: [],
        version: 'WzEsMV0=',
        attributes: existingAttributes,
      });

      await client.deleteActionPolicy({ id: 'policy-id-del-1' });

      expect(mockSavedObjectsClient.delete).toHaveBeenCalledWith(
        ACTION_POLICY_SAVED_OBJECT_TYPE,
        'policy-id-del-1'
      );
      expect(apiKeyService.markApiKeysForInvalidation).toHaveBeenCalledWith(['some-key']);
      expect(apiKeyService.markApiKeysForInvalidation.mock.invocationCallOrder[0]).toBeLessThan(
        mockSavedObjectsClient.delete.mock.invocationCallOrder[0]
      );
    });

    it('does not delete the policy when its API key cannot be queued for invalidation', async () => {
      mockSavedObjectsClient.get.mockResolvedValueOnce({
        id: 'policy-id-del-1',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        references: [],
        version: 'WzEsMV0=',
        attributes: {
          name: 'policy-to-delete',
          description: '',
          destinations: [],
          apiKey: 'some-key',
          apiKeyOwner: 'test-user',
          apiKeyCreatedByUser: false,
          createdBy: { profile_uid: 'elastic_profile_uid' },
          createdAt: '2025-01-01T00:00:00.000Z',
          updatedBy: { profile_uid: 'elastic_profile_uid' },
          updatedAt: '2025-01-01T00:00:00.000Z',
        },
      });
      apiKeyService.markApiKeysForInvalidation.mockResolvedValueOnce([
        { success: false, message: 'index is read-only' },
      ]);

      await expect(client.deleteActionPolicy({ id: 'policy-id-del-1' })).rejects.toMatchObject({
        output: { statusCode: 500 },
        data: {
          code: 'API_KEY_INVALIDATION_FAILED',
          details: { action_policy_id: 'policy-id-del-1' },
        },
      });

      expect(mockSavedObjectsClient.delete).not.toHaveBeenCalled();
      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.stringContaining('Skipped deleting action policy(ies) [policy-id-del-1]'),
        expect.objectContaining({
          labels: {
            code: ALERTING_LOG_CODES.ACTION_POLICY_DELETE_BLOCKED_BY_API_KEY_INVALIDATION,
          },
        })
      );
    });

    it('logs divergence when the key was queued but the delete failed', async () => {
      mockSavedObjectsClient.get.mockResolvedValueOnce({
        id: 'policy-id-del-1',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        references: [],
        version: 'WzEsMV0=',
        attributes: {
          name: 'policy-to-delete',
          description: '',
          destinations: [],
          apiKey: 'some-key',
          apiKeyOwner: 'test-user',
          apiKeyCreatedByUser: false,
          createdBy: { profile_uid: 'elastic_profile_uid' },
          createdAt: '2025-01-01T00:00:00.000Z',
          updatedBy: { profile_uid: 'elastic_profile_uid' },
          updatedAt: '2025-01-01T00:00:00.000Z',
        },
      });
      mockSavedObjectsClient.delete.mockRejectedValueOnce(new Error('delete failed'));

      await expect(client.deleteActionPolicy({ id: 'policy-id-del-1' })).rejects.toThrow(
        'delete failed'
      );

      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.stringContaining(
          'Queued API key(s) for action policy(ies) [policy-id-del-1] for invalidation but failed to delete them'
        ),
        expect.objectContaining({
          labels: { code: ALERTING_LOG_CODES.ACTION_POLICY_API_KEY_INVALIDATION_DIVERGED },
        })
      );
    });

    it('throws 404 when action policy is not found', async () => {
      mockSavedObjectsClient.get.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createGenericNotFoundError(
          ACTION_POLICY_SAVED_OBJECT_TYPE,
          'policy-id-del-404'
        )
      );

      await expect(client.deleteActionPolicy({ id: 'policy-id-del-404' })).rejects.toMatchObject({
        output: { statusCode: 404 },
      });

      expect(mockSavedObjectsClient.delete).not.toHaveBeenCalled();
    });

    it('does not mark API key for invalidation when policy auth was createdByUser', async () => {
      const esoClient = mockEncryptedSavedObjects.getClient();
      (esoClient.getDecryptedAsInternalUser as jest.Mock).mockResolvedValueOnce({
        id: 'policy-id-del-user',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        attributes: {
          apiKey: 'user-created-key',
          apiKeyCreatedByUser: true,
          apiKeyOwner: 'test-user',
        },
        references: [],
      });
      mockSavedObjectsClient.get.mockResolvedValueOnce({
        id: 'policy-id-del-user',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        references: [],
        version: 'WzEsMV0=',
        attributes: {
          name: 'user-policy',
          description: '',
          destinations: [],
          apiKey: 'user-created-key',
          apiKeyOwner: 'test-user',
          apiKeyCreatedByUser: true,
          createdBy: { profile_uid: 'elastic_profile_uid' },
          createdAt: '2025-01-01T00:00:00.000Z',
          updatedBy: { profile_uid: 'elastic_profile_uid' },
          updatedAt: '2025-01-01T00:00:00.000Z',
        },
      });

      await client.deleteActionPolicy({ id: 'policy-id-del-user' });

      expect(mockSavedObjectsClient.delete).toHaveBeenCalledWith(
        ACTION_POLICY_SAVED_OBJECT_TYPE,
        'policy-id-del-user'
      );
      expect(apiKeyService.markApiKeysForInvalidation).not.toHaveBeenCalled();
    });

    it('does not call invalidation when decrypted policy has no apiKey', async () => {
      mockSavedObjectsClient.get.mockResolvedValueOnce({
        id: 'policy-id-del-no-key',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        references: [],
        version: 'WzEsMV0=',
        attributes: {
          name: 'policy-no-key',
          description: '',
          destinations: [],
          apiKeyOwner: 'test-user',
          apiKeyCreatedByUser: false,
          createdBy: { profile_uid: 'elastic_profile_uid' },
          createdAt: '2025-01-01T00:00:00.000Z',
          updatedBy: { profile_uid: 'elastic_profile_uid' },
          updatedAt: '2025-01-01T00:00:00.000Z',
        },
      });
      const esoClient = mockEncryptedSavedObjects.getClient();
      (esoClient.getDecryptedAsInternalUser as jest.Mock).mockResolvedValueOnce({
        id: 'policy-id-del-no-key',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        attributes: {
          apiKeyCreatedByUser: false,
          apiKeyOwner: 'test-user',
        },
        references: [],
      });

      await client.deleteActionPolicy({ id: 'policy-id-del-no-key' });

      expect(mockSavedObjectsClient.delete).toHaveBeenCalledWith(
        ACTION_POLICY_SAVED_OBJECT_TYPE,
        'policy-id-del-no-key'
      );
      expect(apiKeyService.markApiKeysForInvalidation).not.toHaveBeenCalled();
    });
  });

  describe('license gating', () => {
    const licenseError = new Error('license not supported');
    const validData = {
      name: 'my-policy',
      description: 'my-policy description',
      destinations: [{ type: 'workflow' as const, id: 'my-workflow' }],
    };

    beforeEach(() => {
      licenseService.assertActionPoliciesLicense.mockRejectedValue(licenseError);
    });

    it.each([
      ['createActionPolicy', () => client.createActionPolicy({ data: validData })],
      [
        'updateActionPolicy',
        () =>
          client.updateActionPolicy({
            data: { name: 'renamed' },
            id: 'policy-id-update-1',
          }),
      ],
      ['upsertActionPolicy', () => client.upsertActionPolicy({ id: 'policy-1', data: validData })],
      ['enableActionPolicy', () => client.enableActionPolicy({ id: 'policy-1' })],
      ['bulkEnableActionPolicies', () => client.bulkEnableActionPolicies({ ids: ['policy-1'] })],
    ])('%s rejects before any side effect when the license is insufficient', async (_, call) => {
      await expect(call()).rejects.toBe(licenseError);

      expect(apiKeyService.create).not.toHaveBeenCalled();
      expect(mockSavedObjectsClient.get).not.toHaveBeenCalled();
      expect(mockSavedObjectsClient.create).not.toHaveBeenCalled();
      expect(mockSavedObjectsClient.update).not.toHaveBeenCalled();
      expect(mockSavedObjectsClient.bulkUpdate).not.toHaveBeenCalled();
    });

    it.each([
      ['disableActionPolicy', () => client.disableActionPolicy({ id: 'policy-1' })],
      ['bulkDisableActionPolicies', () => client.bulkDisableActionPolicies({ ids: ['policy-1'] })],
      [
        'snoozeActionPolicy',
        () =>
          client.snoozeActionPolicy({ id: 'policy-1', snoozedUntil: '2025-02-01T00:00:00.000Z' }),
      ],
      ['unsnoozeActionPolicy', () => client.unsnoozeActionPolicy({ id: 'policy-1' })],
      ['deleteActionPolicy', () => client.deleteActionPolicy({ id: 'policy-1' })],
      ['findActionPolicies', () => client.findActionPolicies()],
    ])('%s does not check the license', async (_, call) => {
      await call().catch(() => undefined);

      expect(licenseService.assertActionPoliciesLicense).not.toHaveBeenCalled();
    });
  });

  describe('error codes and details', () => {
    it('attaches ACTION_POLICY_NOT_FOUND code and action_policy_id details on getActionPolicy', async () => {
      mockSavedObjectsClient.get.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createGenericNotFoundError(
          ACTION_POLICY_SAVED_OBJECT_TYPE,
          'missing-policy'
        )
      );

      await expect(client.getActionPolicy({ id: 'missing-policy' })).rejects.toMatchObject({
        output: { statusCode: 404 },
        data: {
          code: 'ACTION_POLICY_NOT_FOUND',
          details: { action_policy_id: 'missing-policy' },
        },
      });
    });

    it('attaches ACTION_POLICY_ALREADY_EXISTS code on create conflict', async () => {
      mockSavedObjectsClient.create.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createConflictError(ACTION_POLICY_SAVED_OBJECT_TYPE, 'policy-dup')
      );

      await expect(
        client.createActionPolicy({
          data: {
            name: 'my-policy',
            description: 'my-policy description',
            destinations: [{ type: 'workflow', id: 'my-workflow' }],
            id: 'policy-dup',
          },
        })
      ).rejects.toMatchObject({
        output: { statusCode: 409 },
        data: {
          code: 'ACTION_POLICY_ALREADY_EXISTS',
          details: { action_policy_id: 'policy-dup' },
        },
      });
    });

    it('attaches INVALID_ACTION_POLICY_DATA code with Zod issues when data is invalid', async () => {
      await expect(
        client.createActionPolicy({
          data: {
            name: 'my-policy',
            description: 'my-policy description',
            destinations: [],
          },
        })
      ).rejects.toMatchObject({
        output: { statusCode: 400 },
        data: {
          code: 'INVALID_ACTION_POLICY_DATA',
          details: {
            context: 'create',
            errors: {
              errors: [],
              properties: {
                destinations: {
                  errors: ['At least one destination must be provided'],
                },
              },
            },
          },
        },
      });
    });

    it('attaches ACTION_POLICY_VERSION_CONFLICT code on update version conflict', async () => {
      mockSavedObjectsClient.get.mockResolvedValueOnce({
        id: 'policy-version-conflict',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        references: [],
        version: 'WzEsMV0=',
        attributes: {
          name: 'original',
          description: 'original description',
          enabled: true,
          destinations: [{ type: 'workflow', id: 'w' }],
          apiKey: 'old-api-key',
          apiKeyOwner: 'old-user',
          apiKeyCreatedByUser: false,
          createdBy: { profile_uid: 'creator_profile_uid' },
          createdByUsername: 'creator',
          createdAt: '2024-12-01T00:00:00.000Z',
          updatedBy: { profile_uid: 'updater_profile_uid' },
          updatedByUsername: 'updater',
          updatedAt: '2024-12-01T00:00:00.000Z',
        },
      });
      mockSavedObjectsClient.update.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createConflictError(
          ACTION_POLICY_SAVED_OBJECT_TYPE,
          'policy-version-conflict'
        )
      );

      await expect(
        client.updateActionPolicy({
          data: { destinations: [{ type: 'workflow', id: 'new-workflow' }] },
          id: 'policy-version-conflict',
        })
      ).rejects.toMatchObject({
        output: { statusCode: 409 },
        data: {
          code: 'ACTION_POLICY_VERSION_CONFLICT',
          details: { action_policy_id: 'policy-version-conflict' },
        },
      });
    });

    it('attaches INVALID_DATE_STRING code when snoozedUntil is not a valid ISO datetime', async () => {
      await expect(
        client.snoozeActionPolicy({
          id: 'policy-id-snooze-bad-date',
          snoozedUntil: 'not-a-date',
        })
      ).rejects.toMatchObject({
        output: { statusCode: 400 },
        data: {
          code: 'INVALID_DATE_STRING',
          details: { value: 'not-a-date' },
        },
      });

      expect(mockSavedObjectsClient.update).not.toHaveBeenCalled();
    });
  });

  describe('getRoutingTags', () => {
    const source = (
      id: string,
      name: string,
      enabled: boolean,
      tags?: string[]
    ): ActionPolicyRoutingTagSource => ({ id, name, enabled, matcher: tags ? { tags } : null });

    const mockSources = (policies: ActionPolicyRoutingTagSource[], isTruncated = false) =>
      jest
        .spyOn(actionPolicySavedObjectService, 'findRoutingTagSources')
        .mockResolvedValue({ policies, isTruncated });

    it('reads up to 10,000 policies', async () => {
      const findRoutingTagSources = mockSources([]);

      await client.getRoutingTags({ policiesPerTag: 5 });

      expect(findRoutingTagSources).toHaveBeenCalledWith({ maxPolicies: 10_000 });
    });

    it('groups policies by routing tag', async () => {
      mockSources([
        source('1', 'SRE on call', true, ['rna', 'sre']),
        source('2', 'Digest', true),
        source('3', 'Disabled', false, ['rna']),
      ]);

      const result = await client.getRoutingTags({ policiesPerTag: 5 });

      expect(result).toEqual({
        items: [
          {
            tag: 'rna',
            policy_count: 2,
            policies: [
              { id: '1', name: 'SRE on call' },
              { id: '3', name: 'Disabled' },
            ],
          },
          { tag: 'sre', policy_count: 1, policies: [{ id: '1', name: 'SRE on call' }] },
        ],
        total_tags: 2,
        is_truncated: false,
      });
    });

    it('applies search and policiesPerTag', async () => {
      mockSources([
        source('1', 'A', true, ['rna']),
        source('2', 'B', true, ['rna']),
        source('3', 'C', true, ['sre']),
      ]);

      const result = await client.getRoutingTags({ search: 'rn', policiesPerTag: 1 });

      expect(result.items).toEqual([
        { tag: 'rna', policy_count: 2, policies: [{ id: '1', name: 'A' }] },
      ]);
      expect(result.total_tags).toBe(1);
    });

    it('limits items to 20 tags and reports every matching tag in total_tags', async () => {
      mockSources(
        Array.from({ length: 25 }, (_, i) => source(`p${i}`, `Policy ${i}`, true, [`tag-${i}`]))
      );

      const result = await client.getRoutingTags({ policiesPerTag: 5 });

      expect(result.items).toHaveLength(20);
      expect(result.total_tags).toBe(25);
    });

    it('reports when the policy scan stopped at its ceiling', async () => {
      mockSources([source('1', 'A', true, ['rna'])], true);

      const result = await client.getRoutingTags({ policiesPerTag: 5 });

      expect(result.is_truncated).toBe(true);
    });
  });

  describe('matchActionPolicies', () => {
    const makeFindResponse = (
      items: Array<{
        id: string;
        attributes: ActionPolicySavedObjectAttributes;
      }>,
      total?: number
    ) => ({
      saved_objects: items.map((item) => ({
        id: item.id,
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        attributes: item.attributes,
        references: [],
        score: 0,
      })),
      total: total ?? items.length,
      page: 1,
      per_page: 20,
      pit_id: undefined,
    });

    const baseAttributes: ActionPolicySavedObjectAttributes = {
      name: 'my-policy',
      description: 'desc',
      enabled: true,
      destinations: [{ type: 'workflow', id: 'wf-1' }],
      matcher: null,
      apiKey: 'key',
      apiKeyOwner: 'user',
      apiKeyCreatedByUser: false,
      createdBy: { profile_uid: 'user' },
      createdAt: '2025-01-01T00:00:00.000Z',
      updatedBy: { profile_uid: 'user' },
      updatedAt: '2025-01-01T00:00:00.000Z',
    };

    it('returns catch_all APs for policies with no matcher, and flags truncation', async () => {
      mockSavedObjectsClient.find.mockResolvedValueOnce(
        makeFindResponse(
          [{ id: 'ap-catchall', attributes: { ...baseAttributes, matcher: null } }],
          150
        )
      );

      const result = await client.matchActionPolicies({ routingTags: ['prod'] });

      expect(result.items).toHaveLength(1);
      expect(result.items[0].category).toBe('catch_all');
      expect(result.items[0].action_policy.id).toBe('ap-catchall');
      expect(result.evaluated_count).toBe(1);
      expect(result.is_truncated).toBe(true);
    });

    it('returns metadata for evaluated policies', async () => {
      const { total, evaluatedCount, isTruncated } = {
        total: 250,
        evaluatedCount: 100,
        isTruncated: true,
      };
      mockSavedObjectsClient.find.mockResolvedValueOnce(
        makeFindResponse(
          Array.from({ length: evaluatedCount }, (_, index) => ({
            id: `ap-${index}`,
            attributes: {
              ...baseAttributes,
              matcher: { tags: ['prod'] },
            },
          })),
          total
        )
      );

      const result = await client.matchActionPolicies({ routingTags: ['prod'] });

      expect(result.items).toHaveLength(evaluatedCount);
      expect(result).toMatchObject({
        evaluated_count: evaluatedCount,
        is_truncated: isTruncated,
      });
      expect(mockSavedObjectsClient.find).toHaveBeenCalledTimes(1);
      expect(mockSavedObjectsClient.find).toHaveBeenCalledWith(
        expect.objectContaining({ perPage: 100 })
      );
    });

    it('returns catch_all APs for policies whose matcher has neither tags nor an expression', async () => {
      const matcherAttr: ActionPolicySavedObjectAttributes = {
        ...baseAttributes,
        matcher: { tags: [], expression: '  ' },
      };

      mockSavedObjectsClient.find.mockResolvedValueOnce(
        makeFindResponse([{ id: 'ap-empty-matcher', attributes: matcherAttr }])
      );

      const result = await client.matchActionPolicies({ routingTags: ['prod'] });

      expect(result.items).toHaveLength(1);
      expect(result.items[0].category).toBe('catch_all');
      expect(result.items[0].action_policy.id).toBe('ap-empty-matcher');
    });

    it('returns catch_all APs even when the rule has no tags', async () => {
      mockSavedObjectsClient.find.mockResolvedValueOnce(
        makeFindResponse([{ id: 'ap-catchall', attributes: { ...baseAttributes, matcher: null } }])
      );

      const result = await client.matchActionPolicies({});

      expect(result.items).toHaveLength(1);
      expect(result.items[0].category).toBe('catch_all');
    });

    it('returns tags APs when the rule tags intersect the matcher tag clause', async () => {
      const matcherAttr: ActionPolicySavedObjectAttributes = {
        ...baseAttributes,
        matcher: { tags: ['prod', 'infra'] },
      };

      mockSavedObjectsClient.find.mockResolvedValueOnce(
        makeFindResponse([{ id: 'ap-matcher', attributes: matcherAttr }])
      );

      const result = await client.matchActionPolicies({ routingTags: ['prod'] });

      expect(result.items).toHaveLength(1);
      expect(result.items[0].category).toBe('tags');
      expect(result.items[0].action_policy.id).toBe('ap-matcher');
    });

    it('skips APs whose tag clause does not intersect the rule tags', async () => {
      const matcherAttr: ActionPolicySavedObjectAttributes = {
        ...baseAttributes,
        matcher: { tags: ['staging'] },
      };

      mockSavedObjectsClient.find.mockResolvedValueOnce(
        makeFindResponse([{ id: 'ap-no-match', attributes: matcherAttr }])
      );

      const result = await client.matchActionPolicies({ routingTags: ['prod'] });

      expect(result.items).toHaveLength(0);
    });

    it('skips expression-only matchers that cannot be resolved from rule tags', async () => {
      const matcherAttr: ActionPolicySavedObjectAttributes = {
        ...baseAttributes,
        matcher: { expression: 'alert_status: "active"' },
      };

      mockSavedObjectsClient.find.mockResolvedValueOnce(
        makeFindResponse([{ id: 'ap-expression', attributes: matcherAttr }])
      );

      const result = await client.matchActionPolicies({ routingTags: ['prod'] });

      expect(result.items).toHaveLength(0);
    });

    it('returns tags APs when a matcher has both tags and an expression and the tags intersect', async () => {
      const matcherAttr: ActionPolicySavedObjectAttributes = {
        ...baseAttributes,
        matcher: { tags: ['prod'], expression: 'data.error_count > 0' },
      };

      mockSavedObjectsClient.find.mockResolvedValueOnce(
        makeFindResponse([{ id: 'ap-combined', attributes: matcherAttr }])
      );

      const result = await client.matchActionPolicies({ routingTags: ['prod', 'infra'] });

      expect(result.items).toHaveLength(1);
      expect(result.items[0].category).toBe('tags');
      expect(result.items[0].action_policy.id).toBe('ap-combined');
    });
  });

  describe('domain events', () => {
    const apiOrigin = { actor: 'user', channel: 'api' };

    const storedAttributes: ActionPolicySavedObjectAttributes = {
      name: 'event-policy',
      description: 'event-policy description',
      enabled: true,
      destinations: [
        { type: 'workflow', id: 'workflow-a' },
        { type: 'workflow', id: 'workflow-b' },
      ],
      matcher: { tags: ['prod'], expression: 'severity: critical' },
      grouping: { mode: 'per_field', fields: ['host.name'] },
      throttle: { strategy: 'time_interval', interval: '1h' },
      snoozedUntil: null,
      apiKey: 'some-key',
      apiKeyOwner: 'test-user',
      apiKeyCreatedByUser: false,
      createdBy: { profile_uid: 'elastic_profile_uid' },
      createdAt: '2024-12-01T00:00:00.000Z',
      updatedBy: { profile_uid: 'elastic_profile_uid' },
      updatedAt: '2024-12-01T00:00:00.000Z',
    };

    const storedPolicy = (id: string, attributes = storedAttributes) => ({
      id,
      type: ACTION_POLICY_SAVED_OBJECT_TYPE,
      attributes,
      references: [],
      version: 'WzEsMV0=',
    });

    const publisherContext = (origin: Record<string, string> = apiOrigin) => ({
      request: expect.anything(),
      origin,
    });

    const eventPolicy = (
      id: string,
      policy: Record<string, unknown> = {},
      spaceId: string = 'default'
    ) => ({
      actionPolicyId: id,
      spaceId,
      policy: expect.objectContaining({ id, ...policy }),
    });

    const mockStoredCreate = (id: string) =>
      mockSavedObjectsClient.create.mockResolvedValueOnce({
        id,
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        attributes: {} as ActionPolicySavedObjectAttributes,
        references: [],
        version: 'WzEsMV0=',
      });

    const mockStoredUpdate = () =>
      mockSavedObjectsClient.update.mockResolvedValueOnce({
        id: 'policy-default',
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        attributes: {} as ActionPolicySavedObjectAttributes,
        references: [],
        version: 'WzIsMV0=',
      });

    it('publishes a created event with the stored policy', async () => {
      mockStoredCreate('policy-created');

      await client.createActionPolicy({
        data: {
          name: 'my-policy',
          destinations: [{ type: 'workflow', id: 'my-workflow' }],
          id: 'policy-created',
        },
      });

      expect(eventPublisher.emitActionPolicyCreated).toHaveBeenCalledTimes(1);
      expect(eventPublisher.emitActionPolicyCreated).toHaveBeenCalledWith(publisherContext(), [
        eventPolicy('policy-created', {
          name: 'my-policy',
          enabled: true,
          created_at: '2025-01-01T00:00:00.000Z',
        }),
      ]);
    });

    it('does not publish when the create conflicts', async () => {
      mockSavedObjectsClient.create.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createConflictError(ACTION_POLICY_SAVED_OBJECT_TYPE, 'dup')
      );

      await expect(
        client.createActionPolicy({
          data: {
            name: 'my-policy',
            destinations: [{ type: 'workflow', id: 'my-workflow' }],
            id: 'dup',
          },
        })
      ).rejects.toMatchObject({ output: { statusCode: 409 } });

      expect(eventBus.publish).not.toHaveBeenCalled();
    });

    it('does not publish when the request is invalid', async () => {
      await expect(
        client.createActionPolicy({ data: { name: '', id: 'invalid' } as any })
      ).rejects.toMatchObject({ output: { statusCode: 400 } });

      expect(eventBus.publish).not.toHaveBeenCalled();
    });

    it('publishes an updated event with the policy after the update', async () => {
      mockSavedObjectsClient.get.mockResolvedValueOnce(storedPolicy('policy-updated'));
      mockStoredUpdate();

      await client.updateActionPolicy({
        data: { grouping: null, throttle: null },
        id: 'policy-updated',
      });

      expect(eventPublisher.emitActionPolicyUpdated).toHaveBeenCalledTimes(1);
      expect(eventPublisher.emitActionPolicyUpdated).toHaveBeenCalledWith(publisherContext(), [
        eventPolicy('policy-updated', { name: 'event-policy' }),
      ]);
      const [[, [{ policy }]]] = (eventPublisher.emitActionPolicyUpdated as jest.Mock).mock.calls;
      expect(policy.grouping).toBeUndefined();
      expect(policy.throttle).toBeUndefined();
    });

    it('does not publish when the update hits a version conflict', async () => {
      mockSavedObjectsClient.get.mockResolvedValueOnce(storedPolicy('policy-conflict'));
      mockSavedObjectsClient.update.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createConflictError(
          ACTION_POLICY_SAVED_OBJECT_TYPE,
          'policy-conflict'
        )
      );

      await expect(
        client.updateActionPolicy({ data: { name: 'renamed' }, id: 'policy-conflict' })
      ).rejects.toMatchObject({ output: { statusCode: 409 } });

      expect(eventBus.publish).not.toHaveBeenCalled();
    });

    describe('upsertActionPolicy', () => {
      const upsertData = {
        name: 'upsert-policy',
        destinations: [{ type: 'workflow' as const, id: 'wf-upsert' }],
      };

      it('publishes one created event when the policy did not exist', async () => {
        mockSavedObjectsClient.get.mockRejectedValueOnce(
          SavedObjectsErrorHelpers.createGenericNotFoundError(
            ACTION_POLICY_SAVED_OBJECT_TYPE,
            'policy-upsert'
          )
        );
        mockStoredCreate('policy-upsert');

        await client.upsertActionPolicy({ id: 'policy-upsert', data: upsertData });

        expect(eventBus.publish).toHaveBeenCalledTimes(1);
        expect(eventPublisher.emitActionPolicyCreated).toHaveBeenCalledWith(publisherContext(), [
          eventPolicy('policy-upsert'),
        ]);
      });

      it('publishes one updated event when the policy is replaced', async () => {
        mockSavedObjectsClient.get
          .mockResolvedValueOnce(storedPolicy('policy-upsert'))
          .mockResolvedValueOnce(storedPolicy('policy-upsert'));
        mockStoredUpdate();

        await client.upsertActionPolicy({ id: 'policy-upsert', data: upsertData });

        expect(eventBus.publish).toHaveBeenCalledTimes(1);
        expect(eventPublisher.emitActionPolicyUpdated).toHaveBeenCalledWith(publisherContext(), [
          eventPolicy('policy-upsert', {
            name: 'upsert-policy',
            destinations: [{ type: 'workflow', id: 'wf-upsert' }],
          }),
        ]);
      });
    });

    describe('deleteActionPolicy', () => {
      it('publishes a deleted event with the state the policy had when deleted', async () => {
        mockSavedObjectsClient.get.mockResolvedValueOnce(
          storedPolicy('policy-del', { ...storedAttributes, enabled: false })
        );

        await client.deleteActionPolicy({ id: 'policy-del' });

        expect(eventPublisher.emitActionPolicyDeleted).toHaveBeenCalledTimes(1);
        expect(eventPublisher.emitActionPolicyDeleted).toHaveBeenCalledWith(publisherContext(), [
          eventPolicy('policy-del', { enabled: false, name: 'event-policy' }),
        ]);
        expect(mockSavedObjectsClient.get).toHaveBeenCalledTimes(1);
      });

      it('still rejects with a 404 and publishes nothing when the policy does not exist', async () => {
        mockSavedObjectsClient.get.mockRejectedValueOnce(
          SavedObjectsErrorHelpers.createGenericNotFoundError(
            ACTION_POLICY_SAVED_OBJECT_TYPE,
            'missing'
          )
        );

        await expect(client.deleteActionPolicy({ id: 'missing' })).rejects.toMatchObject({
          output: { statusCode: 404 },
          data: { code: ALERTING_ERROR_CODES.ACTION_POLICY_NOT_FOUND },
        });

        expect(eventBus.publish).not.toHaveBeenCalled();
      });

      it('publishes nothing when the delete fails', async () => {
        mockSavedObjectsClient.get.mockResolvedValueOnce(storedPolicy('policy-del'));
        mockSavedObjectsClient.delete.mockRejectedValueOnce(new Error('boom'));

        await expect(client.deleteActionPolicy({ id: 'policy-del' })).rejects.toThrow('boom');

        expect(eventBus.publish).not.toHaveBeenCalled();
      });
    });

    describe('enableActionPolicy and disableActionPolicy', () => {
      it.each([
        ['enableActionPolicy', 'emitActionPolicyEnabled', true],
        ['disableActionPolicy', 'emitActionPolicyDisabled', false],
      ] as const)('%s calls %s', async (method, emit, enabled) => {
        mockStoredUpdate();
        mockSavedObjectsClient.get.mockResolvedValueOnce(
          storedPolicy('policy-state', { ...storedAttributes, enabled })
        );

        await client[method]({ id: 'policy-state' });

        expect(eventPublisher[emit]).toHaveBeenCalledTimes(1);
        expect(eventPublisher[emit]).toHaveBeenCalledWith(publisherContext(), [
          eventPolicy('policy-state', { enabled }),
        ]);
      });

      it('publishes nothing when the policy does not exist', async () => {
        mockSavedObjectsClient.update.mockRejectedValueOnce(
          SavedObjectsErrorHelpers.createGenericNotFoundError(
            ACTION_POLICY_SAVED_OBJECT_TYPE,
            'missing'
          )
        );

        await expect(client.disableActionPolicy({ id: 'missing' })).rejects.toMatchObject({
          output: { statusCode: 404 },
        });

        expect(eventBus.publish).not.toHaveBeenCalled();
      });
    });

    describe('bulk operations', () => {
      /* Bulk enable and disable publish without awaiting the read-back; the global timers are faked. */
      const flushPromises = () => new Promise<void>((resolve) => realSetImmediate(resolve));

      const bulkUpdateResult = (id: string) => ({
        id,
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        attributes: {},
        references: [],
        version: 'WzMsMV0=',
      });

      const bulkUpdateFailure = (id: string) => ({
        id,
        type: ACTION_POLICY_SAVED_OBJECT_TYPE,
        error: { statusCode: 404, error: 'Not Found', message: 'Not found' },
      });

      it('bulkEnableActionPolicies publishes one enabled event per policy that was written', async () => {
        mockSavedObjectsClient.bulkUpdate.mockResolvedValueOnce({
          saved_objects: [
            bulkUpdateResult('policy-1'),
            bulkUpdateFailure('policy-2'),
            bulkUpdateResult('policy-3'),
          ],
        } as any);
        mockSavedObjectsClient.bulkGet.mockResolvedValueOnce({
          saved_objects: [storedPolicy('policy-1'), storedPolicy('policy-3')],
        });

        await client.bulkEnableActionPolicies({ ids: ['policy-1', 'policy-2', 'policy-3'] });
        await flushPromises();

        expect(mockSavedObjectsClient.bulkGet).toHaveBeenCalledTimes(1);
        expect(mockSavedObjectsClient.bulkGet.mock.calls[0][0]).toEqual([
          { id: 'policy-1', type: ACTION_POLICY_SAVED_OBJECT_TYPE },
          { id: 'policy-3', type: ACTION_POLICY_SAVED_OBJECT_TYPE },
        ]);
        expect(eventPublisher.emitActionPolicyEnabled).toHaveBeenCalledTimes(1);
        expect(eventPublisher.emitActionPolicyEnabled).toHaveBeenCalledWith(publisherContext(), [
          eventPolicy('policy-1'),
          eventPolicy('policy-3'),
        ]);
      });

      it('bulkDisableActionPolicies publishes one disabled event per policy that was written', async () => {
        mockSavedObjectsClient.bulkUpdate.mockResolvedValueOnce({
          saved_objects: [bulkUpdateResult('policy-1')],
        });
        mockSavedObjectsClient.bulkGet.mockResolvedValueOnce({
          saved_objects: [storedPolicy('policy-1', { ...storedAttributes, enabled: false })],
        });

        await client.bulkDisableActionPolicies({ ids: ['policy-1'] });
        await flushPromises();

        expect(eventPublisher.emitActionPolicyDisabled).toHaveBeenCalledTimes(1);
        expect(eventPublisher.emitActionPolicyDisabled).toHaveBeenCalledWith(publisherContext(), [
          eventPolicy('policy-1', { enabled: false }),
        ]);
      });

      it('returns the bulk result before the follow-up read resolves', async () => {
        let resolveRead: (value: {
          saved_objects: Array<ReturnType<typeof storedPolicy>>;
        }) => void = () => {};
        mockSavedObjectsClient.bulkUpdate.mockResolvedValueOnce({
          saved_objects: [bulkUpdateResult('policy-1')],
        });
        mockSavedObjectsClient.bulkGet.mockReturnValueOnce(
          new Promise((resolve) => {
            resolveRead = resolve;
          })
        );

        await expect(client.bulkEnableActionPolicies({ ids: ['policy-1'] })).resolves.toEqual({
          affected_count: 1,
          errors: [],
        });
        expect(eventBus.publish).not.toHaveBeenCalled();

        resolveRead({ saved_objects: [storedPolicy('policy-1')] });
        await flushPromises();

        expect(eventPublisher.emitActionPolicyEnabled).toHaveBeenCalledWith(publisherContext(), [
          eventPolicy('policy-1'),
        ]);
      });

      it('reads and publishes nothing when no policy was written', async () => {
        mockSavedObjectsClient.bulkUpdate.mockResolvedValueOnce({
          saved_objects: [bulkUpdateFailure('policy-1')],
        } as any);

        await client.bulkDisableActionPolicies({ ids: ['policy-1'] });
        await flushPromises();

        expect(mockSavedObjectsClient.bulkGet).not.toHaveBeenCalled();
        expect(eventBus.publish).not.toHaveBeenCalled();
      });

      it('publishes events with ids only and logs when the follow-up read fails', async () => {
        mockSavedObjectsClient.bulkUpdate.mockResolvedValueOnce({
          saved_objects: [bulkUpdateResult('policy-1')],
        });
        mockSavedObjectsClient.bulkGet.mockRejectedValueOnce(new Error('read failed'));

        await expect(client.bulkEnableActionPolicies({ ids: ['policy-1'] })).resolves.toEqual({
          affected_count: 1,
          errors: [],
        });
        await flushPromises();

        expect(eventPublisher.emitActionPolicyEnabled).toHaveBeenCalledWith(publisherContext(), [
          { actionPolicyId: 'policy-1', spaceId: 'default' },
        ]);
        expect(mockLogger.warn).toHaveBeenCalledWith(
          'Failed to read action policies for their domain events',
          expect.objectContaining({
            labels: { code: ALERTING_LOG_CODES.EVENTS_ACTION_POLICY_READ_FAILED },
          })
        );
      });

      it('publishes an id-only event for a written policy the read-back did not return', async () => {
        mockSavedObjectsClient.bulkUpdate.mockResolvedValueOnce({
          saved_objects: [bulkUpdateResult('policy-1'), bulkUpdateResult('policy-2')],
        });
        mockSavedObjectsClient.bulkGet.mockResolvedValueOnce({
          saved_objects: [storedPolicy('policy-1')],
        });

        await client.bulkDisableActionPolicies({ ids: ['policy-1', 'policy-2'] });
        await flushPromises();

        expect(eventPublisher.emitActionPolicyDisabled).toHaveBeenCalledWith(publisherContext(), [
          eventPolicy('policy-1'),
          { actionPolicyId: 'policy-2', spaceId: 'default' },
        ]);
      });

      it('bulkDeleteActionPolicies reads before deleting and publishes only deleted policies', async () => {
        mockSavedObjectsClient.bulkGet.mockResolvedValueOnce({
          saved_objects: [storedPolicy('policy-1'), storedPolicy('policy-2')],
        });
        mockSavedObjectsClient.bulkDelete.mockResolvedValueOnce({
          statuses: [
            { id: 'policy-1', type: ACTION_POLICY_SAVED_OBJECT_TYPE, success: true },
            {
              id: 'policy-2',
              type: ACTION_POLICY_SAVED_OBJECT_TYPE,
              success: false,
              error: { statusCode: 404, error: 'Not Found', message: 'Not found' },
            },
          ],
        });

        await client.bulkDeleteActionPolicies({ ids: ['policy-1', 'policy-2'] });

        expect(mockSavedObjectsClient.bulkGet.mock.invocationCallOrder[0]).toBeLessThan(
          mockSavedObjectsClient.bulkDelete.mock.invocationCallOrder[0]
        );
        expect(eventPublisher.emitActionPolicyDeleted).toHaveBeenCalledTimes(1);
        expect(eventPublisher.emitActionPolicyDeleted).toHaveBeenCalledWith(publisherContext(), [
          eventPolicy('policy-1'),
        ]);
      });

      it('bulkDeleteActionPolicies still deletes and publishes events with ids only when the read fails', async () => {
        mockSavedObjectsClient.bulkGet.mockRejectedValueOnce(new Error('read failed'));
        mockSavedObjectsClient.bulkDelete.mockResolvedValueOnce({
          statuses: [{ id: 'policy-1', type: ACTION_POLICY_SAVED_OBJECT_TYPE, success: true }],
        });

        await expect(client.bulkDeleteActionPolicies({ ids: ['policy-1'] })).resolves.toEqual({
          affected_count: 1,
          errors: [],
        });

        expect(eventPublisher.emitActionPolicyDeleted).toHaveBeenCalledWith(publisherContext(), [
          { actionPolicyId: 'policy-1', spaceId: 'default' },
        ]);
        expect(mockLogger.warn).toHaveBeenCalledWith(
          'Failed to read action policies for their domain events',
          expect.objectContaining({
            labels: { code: ALERTING_LOG_CODES.EVENTS_ACTION_POLICY_READ_FAILED },
          })
        );
      });
    });

    describe('operations that publish no events', () => {
      it('publishes nothing for reads', async () => {
        mockSavedObjectsClient.get.mockResolvedValueOnce(storedPolicy('policy-read'));
        await client.getActionPolicy({ id: 'policy-read' });

        mockSavedObjectsClient.bulkGet.mockResolvedValueOnce({
          saved_objects: [storedPolicy('policy-read')],
        });
        await client.getActionPolicies({ ids: ['policy-read'] });

        expect(eventBus.publish).not.toHaveBeenCalled();
      });

      it('publishes nothing for snooze and unsnooze', async () => {
        mockStoredUpdate();
        mockSavedObjectsClient.get.mockResolvedValueOnce(storedPolicy('policy-snooze'));
        await client.snoozeActionPolicy({
          id: 'policy-snooze',
          snoozedUntil: '2025-02-01T00:00:00.000Z',
        });

        mockStoredUpdate();
        mockSavedObjectsClient.get.mockResolvedValueOnce(storedPolicy('policy-snooze'));
        await client.unsnoozeActionPolicy({ id: 'policy-snooze' });

        mockSavedObjectsClient.bulkUpdate.mockResolvedValue({
          saved_objects: [
            {
              id: 'policy-snooze',
              type: ACTION_POLICY_SAVED_OBJECT_TYPE,
              attributes: {},
              references: [],
              version: 'WzMsMV0=',
            },
          ],
        });
        await client.bulkSnoozeActionPolicies({
          ids: ['policy-snooze'],
          snoozedUntil: '2025-02-01T00:00:00.000Z',
        });
        await client.bulkUnsnoozeActionPolicies({ ids: ['policy-snooze'] });

        expect(eventBus.publish).not.toHaveBeenCalled();
      });

      it('publishes nothing for API key rotation', async () => {
        mockSavedObjectsClient.get.mockResolvedValueOnce(storedPolicy('policy-key'));
        mockStoredUpdate();
        mockSavedObjectsClient.get.mockResolvedValueOnce(storedPolicy('policy-key'));

        await client.updateActionPolicyApiKey({ id: 'policy-key' });

        expect(eventBus.publish).not.toHaveBeenCalled();
      });
    });

    describe('origin', () => {
      const createWithRequest = (
        request: ReturnType<typeof httpServerMock.createKibanaRequest>,
        actor: 'user' | 'internal' = 'user'
      ) =>
        new ActionPolicyClient(
          actionPolicySavedObjectService,
          userService,
          apiKeyService,
          mockEsoClient as any,
          'default',
          licenseService,
          loggerService,
          request,
          actor,
          eventPublisher
        );

      const createData = {
        name: 'my-policy',
        destinations: [{ type: 'workflow' as const, id: 'my-workflow' }],
      };

      it('publishes the ui channel and the app from the execution context for a browser request', async () => {
        const request = httpServerMock.createKibanaRequest({
          headers: {
            'kbn-version': '9.0.0',
            referer: 'http://localhost:5601/app/observability',
            'x-elastic-internal-origin': 'kibana',
            'x-kbn-context': encodeURIComponent(JSON.stringify({ name: 'observability' })),
          },
        });

        await createWithRequest(request).createActionPolicy({ data: createData });

        expect(eventPublisher.emitActionPolicyCreated).toHaveBeenCalledWith(
          { request, origin: { actor: 'user', channel: 'ui', app: 'observability' } },
          expect.any(Array)
        );
      });

      it('publishes the injected actor', async () => {
        await createWithRequest(
          httpServerMock.createKibanaRequest(),
          'internal'
        ).createActionPolicy({
          data: createData,
        });

        expect(eventPublisher.emitActionPolicyCreated).toHaveBeenCalledWith(
          publisherContext({ actor: 'internal', channel: 'api' }),
          expect.any(Array)
        );
      });
    });

    describe('space', () => {
      const createInNamespace = (namespace: string | undefined) =>
        new ActionPolicyClient(
          actionPolicySavedObjectService,
          userService,
          apiKeyService,
          mockEsoClient as any,
          namespace,
          licenseService,
          loggerService,
          httpServerMock.createKibanaRequest(),
          'user',
          eventPublisher
        );

      const createData = {
        name: 'my-policy',
        destinations: [{ type: 'workflow' as const, id: 'my-workflow' }],
      };

      it.each([
        ['the default space', undefined, 'default'],
        ['a custom space', 'space-a', 'space-a'],
      ])('publishes the space id for %s', async (_description, namespace, expectedSpaceId) => {
        mockStoredCreate('policy-space');

        await createInNamespace(namespace).createActionPolicy({ data: createData });

        expect(eventPublisher.emitActionPolicyCreated).toHaveBeenCalledWith(publisherContext(), [
          eventPolicy('policy-space', {}, expectedSpaceId),
        ]);
      });
    });
  });
});
