/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type { KibanaRequest } from '@kbn/core/server';
import { elasticsearchServiceMock, httpServerMock } from '@kbn/core/server/mocks';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import { asSpaceId } from '@kbn/core-spaces-common';
import {
  CONTEXT_ENGINE_ENABLED_SETTING_ID,
  CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID,
} from '@kbn/management-settings-ids';
import type { CheckPrivilegesPayload } from '@kbn/security-plugin/server';
import { spacesMock } from '@kbn/spaces-plugin/server/mocks';
import { apiPrivileges } from '../../common/features';
import type { RecallJsonResponse } from '../../common/http_api/recall';
import type { AiIndexDataReadServiceApi } from '../ai_indices/data_read_service';
import { AiIndexThrottledError } from '../ai_indices/errors';
import type { RecallService } from '../recall/service';
import {
  ContextEngineDisabledError,
  MANAGE_MEMORY_REQUIRED_MESSAGE,
  MemoryDisabledError,
  MemoryForbiddenError,
  NO_PROFILE_MESSAGE,
  READ_REQUIRED_MESSAGE,
} from '../session_memory_client/errors';
import type { GetAiIndexDataReadServiceParams } from '../types';
import type { RecallClientDeps, RecallInput } from './client';
import { createRecallClient } from './client';

const actionOf = (privilege: string) => `api:${privilege}`;

type AuthenticatedPrincipal = ReturnType<
  RecallClientDeps['core']['security']['authc']['getPrincipal']
>;

const serviceAccount: AuthenticatedPrincipal = {
  type: 'service_account',
  serviceAccountId: 'kibana/ops-agent',
  variant: 'stack',
};
const SERVICE_ACCOUNT_USER_ID = 'service_account:kibana/ops-agent';

const recalled: RecallJsonResponse = {
  results: [{ id: 'ki-1', source: 'ai_index:ops', content: 'Checkout depends on payments' }],
  took_ms: 12,
};

describe('recall client', () => {
  let settings: Record<string, boolean>;
  let callerUserId: string | null;
  let principal: AuthenticatedPrincipal;
  let grantedPrivileges: Set<string>;
  let getCurrentProfileId: jest.Mock<Promise<string | null>>;
  let checkPrivileges: jest.Mock;
  let esClient: ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>;
  let asScoped: jest.Mock;
  let readService: jest.Mocked<AiIndexDataReadServiceApi>;
  let getAiIndexDataReadService: jest.Mock<
    AiIndexDataReadServiceApi,
    [GetAiIndexDataReadServiceParams]
  >;
  let recallService: jest.Mocked<RecallService>;
  let spaces: ReturnType<typeof spacesMock.createStart> | undefined;
  let request: KibanaRequest;

  const recall = (input: Partial<RecallInput> = {}) => {
    const uiSettingsClient = {
      get: jest.fn(async (key: string) => {
        if (!(key in settings)) {
          throw new Error(`failed to read ${key}`);
        }
        return settings[key];
      }),
    };
    const deps = {
      core: {
        savedObjects: { getScopedClient: jest.fn(() => ({})) },
        uiSettings: {
          asScopedToClient: jest.fn(() => uiSettingsClient),
          globalAsScopedToClient: jest.fn(() => uiSettingsClient),
        },
        userProfile: { getCurrentProfileId },
        security: { authc: { getPrincipal: jest.fn(() => principal) } },
        elasticsearch: { client: { asScoped } },
      },
      authz: {
        checkPrivilegesDynamicallyWithRequest: jest.fn(() => checkPrivileges),
        actions: { api: { get: actionOf } },
      },
      spaces,
      recallService,
      getAiIndexDataReadService,
    } as unknown as RecallClientDeps;
    return createRecallClient(deps, request).recall({
      query: 'Why is checkout slow?',
      include: ['ai_index:*'],
      ...input,
    });
  };

  const recallRequest = () => recallService.recall.mock.calls[0][1];

  beforeEach(() => {
    settings = {
      [CONTEXT_ENGINE_ENABLED_SETTING_ID]: true,
      [CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID]: true,
    };
    callerUserId = 'jdoe';
    principal = { type: 'user', username: 'jdoe' };
    grantedPrivileges = new Set([actionOf(apiPrivileges.readContextEngine)]);
    getCurrentProfileId = jest.fn(async () => callerUserId);
    checkPrivileges = jest.fn(async (payload: CheckPrivilegesPayload) => ({
      hasAllRequested: false,
      username: 'jdoe',
      privileges: {
        kibana: [payload.kibana ?? []].flat().map((privilege) => ({
          privilege,
          authorized: grantedPrivileges.has(privilege),
        })),
        elasticsearch: { cluster: [], index: {} },
      },
    }));
    esClient = elasticsearchServiceMock.createElasticsearchClient();
    asScoped = jest.fn(() => ({ asCurrentUser: esClient }));
    readService = { query: jest.fn(), describe: jest.fn(), list: jest.fn(), search: jest.fn() };
    getAiIndexDataReadService = jest.fn((_params: GetAiIndexDataReadServiceParams) => readService);
    recallService = { recall: jest.fn() };
    recallService.recall.mockResolvedValue(recalled);
    spaces = undefined;
    request = httpServerMock.createKibanaRequest();
  });

  describe('settings', () => {
    it('throws without recalling or reading the memory setting while Context Engine is turned off', async () => {
      settings = { [CONTEXT_ENGINE_ENABLED_SETTING_ID]: false };

      await expect(recall({ include: ['session_events'] })).rejects.toThrow(
        ContextEngineDisabledError
      );
      expect(checkPrivileges).not.toHaveBeenCalled();
      expect(recallService.recall).not.toHaveBeenCalled();
    });

    it.each<[RecallInput['include']]>([
      [['session_events']],
      [['session_memory']],
      [['session_events', 'ai_index:*']],
    ])('throws without recalling for include %j while memory is turned off', async (include) => {
      settings[CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID] = false;

      await expect(recall({ include })).rejects.toThrow(MemoryDisabledError);
      expect(checkPrivileges).not.toHaveBeenCalled();
      expect(recallService.recall).not.toHaveBeenCalled();
    });

    it.each<[RecallInput['include']]>([[['ai_index:*']], [['ai_index:ops']]])(
      'recalls for include %j without reading the memory setting',
      async (include) => {
        settings = { [CONTEXT_ENGINE_ENABLED_SETTING_ID]: true };

        await expect(recall({ include })).resolves.toEqual(recalled);
        expect(recallRequest()).toMatchObject({ include });
      }
    );

    it('recalls from the session stores while memory is turned on', async () => {
      await recall({ include: ['session_events', 'session_memory'] });

      expect(recallRequest()).toMatchObject({ include: ['session_events', 'session_memory'] });
    });
  });

  describe('privileges', () => {
    it('checks read and manage memory in one call', async () => {
      await recall();

      expect(checkPrivileges.mock.calls).toEqual([
        [
          {
            kibana: [
              actionOf(apiPrivileges.readContextEngine),
              actionOf(apiPrivileges.manageMemory),
            ],
          },
        ],
      ]);
    });

    it('throws Forbidden without looking up the caller when the read privilege is missing', async () => {
      grantedPrivileges.clear();

      await expect(recall()).rejects.toThrow(new MemoryForbiddenError(READ_REQUIRED_MESSAGE));
      expect(getCurrentProfileId).not.toHaveBeenCalled();
      expect(getAiIndexDataReadService).not.toHaveBeenCalled();
      expect(recallService.recall).not.toHaveBeenCalled();
    });

    it('throws Forbidden with manage memory but without the read privilege', async () => {
      grantedPrivileges = new Set([actionOf(apiPrivileges.manageMemory)]);

      await expect(recall({ userId: 'u_other' })).rejects.toThrow(
        new MemoryForbiddenError(READ_REQUIRED_MESSAGE)
      );
      expect(recallService.recall).not.toHaveBeenCalled();
    });
  });

  describe('target user', () => {
    it('is the caller when userId is left out', async () => {
      await recall();

      expect(recallRequest()).toMatchObject({ user_id: 'jdoe' });
    });

    it('is the caller naming itself, without manage memory', async () => {
      await recall({ userId: 'jdoe' });

      expect(recallRequest()).toMatchObject({ user_id: 'jdoe' });
    });

    it('is the named user with manage memory, without looking up the caller', async () => {
      grantedPrivileges.add(actionOf(apiPrivileges.manageMemory));

      await recall({ userId: 'u_other' });

      expect(recallRequest()).toMatchObject({ user_id: 'u_other' });
      expect(getCurrentProfileId).not.toHaveBeenCalled();
    });

    it('is the named user when the caller has no profile, with manage memory', async () => {
      callerUserId = null;
      grantedPrivileges.add(actionOf(apiPrivileges.manageMemory));

      await recall({ userId: 'u_someone' });

      expect(recallRequest()).toMatchObject({ user_id: 'u_someone' });
    });

    it('throws Forbidden when naming another user without manage memory', async () => {
      await expect(recall({ userId: 'u_other' })).rejects.toThrow(
        new MemoryForbiddenError(MANAGE_MEMORY_REQUIRED_MESSAGE)
      );
      expect(getAiIndexDataReadService).not.toHaveBeenCalled();
      expect(recallService.recall).not.toHaveBeenCalled();
    });

    it('throws Forbidden for a caller without a profile and without userId', async () => {
      callerUserId = null;

      await expect(recall()).rejects.toThrow(new MemoryForbiddenError(NO_PROFILE_MESSAGE));
      expect(recallService.recall).not.toHaveBeenCalled();
    });

    it('throws Forbidden for a caller without a profile naming a user, without manage memory', async () => {
      callerUserId = null;

      await expect(recall({ userId: 'jdoe' })).rejects.toThrow(
        new MemoryForbiddenError(MANAGE_MEMORY_REQUIRED_MESSAGE)
      );
      expect(recallService.recall).not.toHaveBeenCalled();
    });

    it('is the service account when the caller is one, without a user profile', async () => {
      principal = serviceAccount;
      callerUserId = null;

      await recall();

      expect(recallRequest()).toMatchObject({ user_id: SERVICE_ACCOUNT_USER_ID });
      expect(getCurrentProfileId).not.toHaveBeenCalled();
    });

    it('is the service account naming itself, without manage memory', async () => {
      principal = serviceAccount;

      await recall({ userId: SERVICE_ACCOUNT_USER_ID });

      expect(recallRequest()).toMatchObject({ user_id: SERVICE_ACCOUNT_USER_ID });
    });

    it('throws Forbidden for a service account naming another user without manage memory', async () => {
      principal = serviceAccount;

      await expect(recall({ userId: 'jdoe' })).rejects.toThrow(
        new MemoryForbiddenError(MANAGE_MEMORY_REQUIRED_MESSAGE)
      );
      expect(recallService.recall).not.toHaveBeenCalled();
    });

    it('rethrows a failed profile lookup without recalling', async () => {
      const error = new Error('profile activation failed');
      getCurrentProfileId.mockRejectedValueOnce(error);

      await expect(recall()).rejects.toThrow(error);
      expect(recallService.recall).not.toHaveBeenCalled();
    });
  });

  describe('recall', () => {
    it('searches AI indices as the caller and returns the service response', async () => {
      const response = await recall();

      expect(asScoped).toHaveBeenCalledWith(request);
      expect(getAiIndexDataReadService).toHaveBeenCalledWith({ esClient, request });
      expect(recallService.recall).toHaveBeenCalledWith(
        { aiIndexDataReadService: readService, spaceId: 'default' },
        { query: 'Why is checkout slow?', user_id: 'jdoe', include: ['ai_index:*'] }
      );
      expect(response).toBe(recalled);
    });

    it('recalls in the request space', async () => {
      spaces = spacesMock.createStart();
      spaces.spacesService.getSpaceId.mockReturnValue(asSpaceId('marketing'));

      await recall({ include: ['session_memory'] });

      expect(spaces.spacesService.getSpaceId).toHaveBeenCalledWith(request);
      expect(recallService.recall).toHaveBeenCalledWith(
        { aiIndexDataReadService: readService, spaceId: 'marketing' },
        { query: 'Why is checkout slow?', user_id: 'jdoe', include: ['session_memory'] }
      );
    });

    it('passes the session ids and token budget to the service', async () => {
      await recall({
        include: ['session_events', 'ai_index:ops-memory'],
        sessionIds: ['s1', 's2'],
        tokenBudget: 2000,
      });

      expect(recallRequest()).toEqual({
        query: 'Why is checkout slow?',
        user_id: 'jdoe',
        include: ['session_events', 'ai_index:ops-memory'],
        session_ids: ['s1', 's2'],
        token_budget: 2000,
      });
    });

    it.each([
      [
        'an Elasticsearch 429',
        new errors.ResponseError(
          elasticsearchClientMock.createApiResponse({
            statusCode: 429,
            body: { error: { type: 'es_rejected_execution_exception', reason: 'too many' } },
          })
        ),
      ],
      ['a throttled readability probe', new AiIndexThrottledError('too many requests')],
      ['a generic error', new Error('cluster unavailable')],
    ])('rethrows %s from the service unchanged', async (_name, error) => {
      recallService.recall.mockRejectedValueOnce(error);

      await expect(recall()).rejects.toBe(error);
    });
  });
});
