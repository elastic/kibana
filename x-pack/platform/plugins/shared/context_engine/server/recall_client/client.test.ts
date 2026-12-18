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
import type {
  RecallFormat,
  RecallJsonResponse,
  RecallResponse,
  RecallYamlResponse,
} from '@kbn/context-engine-common';
import {
  CONTEXT_ENGINE_ENABLED_SETTING_ID,
  CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID,
  CONTEXT_ENGINE_RECALL_RERANKER_ENABLED_SETTING_ID,
  CONTEXT_ENGINE_RECALL_RERANKER_INFERENCE_ID_SETTING_ID,
} from '@kbn/management-settings-ids';
import type { CheckPrivilegesPayload } from '@kbn/security-plugin/server';
import { apiPrivileges } from '../../common/features';
import type { AiIndexDataReadServiceApi } from '../ai_indices/data_read_service';
import { AiIndexThrottledError } from '../ai_indices/errors';
import type {
  RecallRerankSettings,
  RecallService,
  RecallServiceResult,
  RecallStats,
} from '../recall/service';
import {
  ContextEngineDisabledError,
  MANAGE_MEMORY_REQUIRED_MESSAGE,
  MemoryDisabledError,
  MemoryForbiddenError,
  NO_PROFILE_MESSAGE,
  READ_REQUIRED_MESSAGE,
} from '../session_memory_client/errors';
import type { ReportRecallInput } from '../telemetry';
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

const defaultStats: RecallStats = {
  tokensReturned: 24,
  candidatesReranked: { total: 3, sessionEvents: 0, sessionMemory: 0, aiIndex: 3 },
  resultsReturned: { total: 1, sessionEvents: 0, sessionMemory: 0, aiIndex: 1 },
};

const serviceResult = <TResponse extends RecallResponse>(
  response: TResponse,
  stats: RecallStats = defaultStats
): RecallServiceResult<TResponse> => ({ response, stats });

describe('recall client', () => {
  let settings: Record<string, boolean | string>;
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
  let analyticsService: { reportRecall: jest.Mock<void, [ReportRecallInput]> };
  let request: KibanaRequest;
  let auditLog: jest.Mock;
  let auditAsScoped: jest.Mock;

  const buildClient = () => {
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
        security: {
          audit: { asScoped: auditAsScoped },
          authc: { getPrincipal: jest.fn(() => principal) },
        },
        elasticsearch: { client: { asScoped } },
      },
      authz: {
        checkPrivilegesDynamicallyWithRequest: jest.fn(() => checkPrivileges),
        actions: { api: { get: actionOf } },
      },
      recallService,
      getAiIndexDataReadService,
      analyticsService,
    } as unknown as RecallClientDeps;
    return createRecallClient(deps, request);
  };

  const recall = (input: Partial<RecallInput> = {}) =>
    buildClient().recall({
      query: 'Why is checkout slow?',
      include: ['ai_index:*'],
      ...input,
    });

  const auditedEvents = () => auditLog.mock.calls.map(([event]) => event);
  const recallRequest = () => recallService.recall.mock.calls[0][1];

  beforeEach(() => {
    settings = {
      [CONTEXT_ENGINE_ENABLED_SETTING_ID]: true,
      [CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID]: true,
      [CONTEXT_ENGINE_RECALL_RERANKER_ENABLED_SETTING_ID]: true,
      [CONTEXT_ENGINE_RECALL_RERANKER_INFERENCE_ID_SETTING_ID]: '',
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
    readService = {
      query: jest.fn(),
      describe: jest.fn(),
      export: jest.fn(),
      listByIds: jest.fn(),
      list: jest.fn(),
      search: jest.fn(),
    };
    getAiIndexDataReadService = jest.fn((_params: GetAiIndexDataReadServiceParams) => readService);
    recallService = { recall: jest.fn() };
    recallService.recall.mockResolvedValue(serviceResult(recalled));
    analyticsService = { reportRecall: jest.fn() };
    request = httpServerMock.createKibanaRequest();
    auditLog = jest.fn();
    auditAsScoped = jest.fn(() => ({ log: auditLog }));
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
        delete settings[CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID];

        await expect(recall({ include })).resolves.toEqual(recalled);
        expect(recallRequest()).toMatchObject({ include });
      }
    );

    it.each<[boolean, string, RecallRerankSettings]>([
      [false, '', { enabled: false }],
      [true, ' my-reranker ', { enabled: true, inferenceId: 'my-reranker' }],
    ])(
      'recalls with reranker enabled %s and inference ID %j',
      async (enabled, inferenceId, rerank) => {
        settings[CONTEXT_ENGINE_RECALL_RERANKER_ENABLED_SETTING_ID] = enabled;
        settings[CONTEXT_ENGINE_RECALL_RERANKER_INFERENCE_ID_SETTING_ID] = inferenceId;

        await recall();

        expect(recallService.recall.mock.calls[0][0]).toMatchObject({ rerank });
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
        { aiIndexDataReadService: readService, spaceId: 'default', rerank: { enabled: true } },
        { query: 'Why is checkout slow?', user_id: 'jdoe', include: ['ai_index:*'] }
      );
      expect(response).toBe(recalled);
    });

    it('recalls in the request space', async () => {
      request = httpServerMock.createKibanaRequest({ spaceId: 'marketing' });

      await recall({ include: ['session_memory'] });

      expect(recallService.recall).toHaveBeenCalledWith(
        { aiIndexDataReadService: readService, spaceId: 'marketing', rerank: { enabled: true } },
        { query: 'Why is checkout slow?', user_id: 'jdoe', include: ['session_memory'] }
      );
    });

    it('passes the session ids and token budget to the service without format when omitted', async () => {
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
      expect(recallRequest()).not.toHaveProperty('format');
    });

    it('defaults to json when format is omitted and forwards explicit json, yaml, and dynamic formats', async () => {
      const yamlResponse: RecallYamlResponse = {
        context:
          'results:\n  - id: ki-1\n    source: ai_index:ops\n    content: Checkout depends on payments\n',
        took_ms: 9,
      };
      const client = buildClient();

      const defaultResponse: RecallJsonResponse = await client.recall({
        query: 'Why is checkout slow?',
        include: ['ai_index:*'],
      });
      expect(defaultResponse).toBe(recalled);
      expect(recallService.recall.mock.calls[0][1]).not.toHaveProperty('format');

      const jsonResponse: RecallJsonResponse = await client.recall({
        query: 'Why is checkout slow?',
        include: ['ai_index:*'],
        format: 'json',
      });
      expect(jsonResponse).toBe(recalled);
      expect(recallService.recall.mock.calls[1][1]).toMatchObject({ format: 'json' });

      recallService.recall.mockResolvedValueOnce(serviceResult(yamlResponse));
      const typedYamlResponse: RecallYamlResponse = await client.recall({
        query: 'Why is checkout slow?',
        include: ['ai_index:*'],
        format: 'yaml',
      });
      expect(typedYamlResponse).toBe(yamlResponse);
      expect(recallService.recall.mock.calls[2][1]).toMatchObject({ format: 'yaml' });

      const dynamicFormat: RecallFormat = 'yaml';
      recallService.recall.mockResolvedValueOnce(serviceResult(yamlResponse));
      const dynamicResponse: RecallResponse = await client.recall({
        query: 'Why is checkout slow?',
        include: ['ai_index:*'],
        format: dynamicFormat,
      });
      expect(dynamicResponse).toBe(yamlResponse);
      expect(recallService.recall.mock.calls[3][1]).toMatchObject({ format: 'yaml' });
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

  describe('audit', () => {
    describe('AI-index-only recall emits no memory_recall audit event', () => {
      it.each<[RecallInput['include']]>([[['ai_index:*']], [['ai_index:ops']]])(
        'emits no audit event on success for include %j',
        async (include) => {
          await recall({ include });

          expect(auditLog).not.toHaveBeenCalled();
        }
      );

      it('emits no audit event on authorization failure', async () => {
        grantedPrivileges.clear();

        await expect(recall({ include: ['ai_index:ops'] })).rejects.toThrow(MemoryForbiddenError);
        expect(auditLog).not.toHaveBeenCalled();
      });

      it('emits no audit event when naming another user without manage memory', async () => {
        await expect(recall({ include: ['ai_index:*'], userId: 'u_other' })).rejects.toThrow(
          MemoryForbiddenError
        );
        expect(auditLog).not.toHaveBeenCalled();
      });

      it('emits no audit event on service failure', async () => {
        const error = new Error('cluster unavailable');
        recallService.recall.mockRejectedValueOnce(error);

        await expect(recall({ include: ['ai_index:ops'] })).rejects.toBe(error);
        expect(auditLog).not.toHaveBeenCalled();
      });
    });

    describe('disabled settings emit no audit event', () => {
      it('emits no audit event when Context Engine is turned off', async () => {
        settings = { [CONTEXT_ENGINE_ENABLED_SETTING_ID]: false };

        await expect(recall({ include: ['session_events'] })).rejects.toThrow(
          ContextEngineDisabledError
        );
        expect(auditLog).not.toHaveBeenCalled();
      });

      it.each<[RecallInput['include']]>([
        [['session_events']],
        [['session_memory']],
        [['session_events', 'ai_index:*']],
      ])('emits no audit event for include %j when memory is turned off', async (include) => {
        settings[CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID] = false;

        await expect(recall({ include })).rejects.toThrow(MemoryDisabledError);
        expect(auditLog).not.toHaveBeenCalled();
      });
    });

    describe('successful short-term memory recall', () => {
      const secretQuery = 'secret-query-canary-9876';
      const secretContent = 'secret-recalled-content-4321';
      const secretSessionId = 'secret-session-id-5555';

      beforeEach(() => {
        recallService.recall.mockResolvedValue(
          serviceResult({
            results: [
              {
                id: 'm1',
                session_id: secretSessionId,
                source: 'session_memory',
                date: '2026-11-21T10:00:00.000Z',
                content: secretContent,
              },
            ],
            took_ms: 8,
          })
        );
      });

      it.each<[RecallInput['include'], string[], string]>([
        [['session_events'], ['session_events'], 'User has recalled session_events'],
        [['session_memory'], ['session_memory'], 'User has recalled session_memory'],
        [
          ['session_memory', 'session_events', 'session_memory'],
          ['session_events', 'session_memory'],
          'User has recalled session_events, session_memory',
        ],
        [
          ['session_events', 'ai_index:ops'],
          ['session_events'],
          'User has recalled session_events',
        ],
      ])(
        'emits one success audit event for include %j with canonical short-term tags',
        async (include, expectedTags, expectedMessage) => {
          await recall({
            query: secretQuery,
            include,
            sessionIds: [secretSessionId],
          });

          expect(auditAsScoped).toHaveBeenCalledWith(request);
          expect(auditedEvents()).toEqual([
            {
              message: expectedMessage,
              event: {
                action: 'memory_recall',
                category: ['database'],
                type: ['access'],
                outcome: 'success',
              },
              tags: expectedTags,
              user: { target: { id: 'jdoe' } },
            },
          ]);
          const serialized = JSON.stringify(auditedEvents()[0]);
          expect(serialized).not.toContain(secretQuery);
          expect(serialized).not.toContain(secretContent);
          expect(serialized).not.toContain(secretSessionId);
          expect(serialized).not.toContain('ai_index');
        }
      );

      it('records the service account as target user', async () => {
        principal = serviceAccount;
        callerUserId = null;

        await recall({ query: secretQuery, include: ['session_events'] });

        expect(auditedEvents()).toEqual([
          expect.objectContaining({
            event: expect.objectContaining({ action: 'memory_recall', outcome: 'success' }),
            tags: ['session_events'],
            user: { target: { id: SERVICE_ACCOUNT_USER_ID } },
          }),
        ]);
      });

      it('records the named target user when the caller has manage memory', async () => {
        grantedPrivileges.add(actionOf(apiPrivileges.manageMemory));

        await recall({ query: secretQuery, userId: 'u_other', include: ['session_memory'] });

        expect(auditedEvents()).toEqual([
          expect.objectContaining({
            event: expect.objectContaining({ action: 'memory_recall', outcome: 'success' }),
            tags: ['session_memory'],
            user: { target: { id: 'u_other' } },
          }),
        ]);
      });

      it('emits the same success audit event for yaml without leaking YAML content', async () => {
        recallService.recall.mockResolvedValueOnce(
          serviceResult({
            context: `results:\n  - id: m1\n    session_id: ${secretSessionId}\n    source: session_memory\n    date: 2026-11-21T10:00:00.000Z\n    content: ${secretContent}\n`,
            took_ms: 8,
          })
        );

        await recall({
          query: secretQuery,
          include: ['session_memory'],
          sessionIds: [secretSessionId],
          format: 'yaml',
        });

        expect(auditedEvents()).toEqual([
          {
            message: 'User has recalled session_memory',
            event: {
              action: 'memory_recall',
              category: ['database'],
              type: ['access'],
              outcome: 'success',
            },
            tags: ['session_memory'],
            user: { target: { id: 'jdoe' } },
          },
        ]);
        const serialized = JSON.stringify(auditedEvents()[0]);
        expect(serialized).not.toContain(secretQuery);
        expect(serialized).not.toContain(secretContent);
        expect(serialized).not.toContain(secretSessionId);
      });
    });

    describe('authorization failures', () => {
      it('audits missing read privilege without user when no userId was named', async () => {
        grantedPrivileges.clear();

        await expect(recall({ include: ['session_events'] })).rejects.toThrow(
          new MemoryForbiddenError(READ_REQUIRED_MESSAGE)
        );

        expect(auditedEvents()).toEqual([
          {
            message: 'Failed attempt to recall session_events',
            event: {
              action: 'memory_recall',
              category: ['database'],
              type: ['access'],
              outcome: 'failure',
            },
            tags: ['session_events'],
            error: {
              code: 'Forbidden',
              message: READ_REQUIRED_MESSAGE,
            },
          },
        ]);
        expect(auditedEvents()[0]).not.toHaveProperty('user');
      });

      it('audits missing read privilege with user when userId was named', async () => {
        grantedPrivileges.clear();

        await expect(recall({ userId: 'u_other', include: ['session_memory'] })).rejects.toThrow(
          new MemoryForbiddenError(READ_REQUIRED_MESSAGE)
        );

        expect(auditedEvents()).toEqual([
          expect.objectContaining({
            event: expect.objectContaining({ action: 'memory_recall', outcome: 'failure' }),
            tags: ['session_memory'],
            user: { target: { id: 'u_other' } },
            error: {
              code: 'Forbidden',
              message: READ_REQUIRED_MESSAGE,
            },
          }),
        ]);
      });

      it('audits missing manage memory with target user when naming another user', async () => {
        await expect(
          recall({ userId: 'u_other', include: ['session_memory', 'session_events'] })
        ).rejects.toThrow(new MemoryForbiddenError(MANAGE_MEMORY_REQUIRED_MESSAGE));

        expect(auditedEvents()).toEqual([
          expect.objectContaining({
            message: 'Failed attempt to recall session_events, session_memory',
            event: expect.objectContaining({ action: 'memory_recall', outcome: 'failure' }),
            tags: ['session_events', 'session_memory'],
            user: { target: { id: 'u_other' } },
            error: {
              code: 'Forbidden',
              message: MANAGE_MEMORY_REQUIRED_MESSAGE,
            },
          }),
        ]);
      });

      it('audits caller without a profile omitting user when userId is omitted', async () => {
        callerUserId = null;

        await expect(recall({ include: ['session_events'] })).rejects.toThrow(
          new MemoryForbiddenError(NO_PROFILE_MESSAGE)
        );

        expect(auditedEvents()).toEqual([
          expect.objectContaining({
            event: expect.objectContaining({ action: 'memory_recall', outcome: 'failure' }),
            tags: ['session_events'],
            error: {
              code: 'Forbidden',
              message: NO_PROFILE_MESSAGE,
            },
          }),
        ]);
        expect(auditedEvents()[0]).not.toHaveProperty('user');
      });

      it('audits caller without a profile naming a user without manage memory', async () => {
        callerUserId = null;

        await expect(recall({ userId: 'jdoe', include: ['session_memory'] })).rejects.toThrow(
          new MemoryForbiddenError(MANAGE_MEMORY_REQUIRED_MESSAGE)
        );

        expect(auditedEvents()).toEqual([
          expect.objectContaining({
            event: expect.objectContaining({ action: 'memory_recall', outcome: 'failure' }),
            tags: ['session_memory'],
            user: { target: { id: 'jdoe' } },
            error: {
              code: 'Forbidden',
              message: MANAGE_MEMORY_REQUIRED_MESSAGE,
            },
          }),
        ]);
      });
    });

    describe('runtime failures', () => {
      const secretQuery = 'sensitive-query-text-7744';

      it('sanitizes an Elasticsearch 429 ResponseError and rethrows the original error', async () => {
        const esError = new errors.ResponseError(
          elasticsearchClientMock.createApiResponse({
            statusCode: 429,
            body: {
              error: {
                type: 'es_rejected_execution_exception',
                reason: `rejected search for "${secretQuery}" on internal shard`,
              },
            },
          })
        );
        recallService.recall.mockRejectedValueOnce(esError);

        await expect(
          recall({ query: secretQuery, include: ['session_events', 'ai_index:ops'] })
        ).rejects.toBe(esError);

        expect(auditedEvents()).toEqual([
          {
            message: 'Failed attempt to recall session_events',
            event: {
              action: 'memory_recall',
              category: ['database'],
              type: ['access'],
              outcome: 'failure',
            },
            tags: ['session_events'],
            user: { target: { id: 'jdoe' } },
            error: {
              code: 'ResponseError',
              message: 'ResponseError (status 429)',
            },
          },
        ]);
        const serialized = JSON.stringify(auditedEvents()[0]);
        expect(serialized).not.toContain(secretQuery);
        expect(serialized).not.toContain('es_rejected_execution_exception');
        expect(serialized).not.toContain('internal shard');
      });

      it('sanitizes a generic Error whose message contains the query and rethrows it unchanged', async () => {
        const error = new Error(`search failed for query "${secretQuery}"`);
        recallService.recall.mockRejectedValueOnce(error);

        await expect(recall({ query: secretQuery, include: ['session_memory'] })).rejects.toBe(
          error
        );

        expect(auditedEvents()).toEqual([
          {
            message: 'Failed attempt to recall session_memory',
            event: {
              action: 'memory_recall',
              category: ['database'],
              type: ['access'],
              outcome: 'failure',
            },
            tags: ['session_memory'],
            user: { target: { id: 'jdoe' } },
            error: {
              code: 'Error',
              message: 'Error',
            },
          },
        ]);
        expect(JSON.stringify(auditedEvents()[0])).not.toContain(secretQuery);
      });

      it('preserves a custom Error name while stripping its message', async () => {
        const error = Object.assign(new Error(`timed out on "${secretQuery}"`), {
          name: 'TimeoutError',
        });
        recallService.recall.mockRejectedValueOnce(error);

        await expect(recall({ query: secretQuery, include: ['session_events'] })).rejects.toBe(
          error
        );

        expect(auditedEvents()).toEqual([
          expect.objectContaining({
            error: { code: 'TimeoutError', message: 'TimeoutError' },
            user: { target: { id: 'jdoe' } },
          }),
        ]);
        expect(JSON.stringify(auditedEvents()[0])).not.toContain(secretQuery);
      });

      it('sanitizes a non-Error rejection containing the query and rethrows it unchanged', async () => {
        const rawRejection = `raw rejection containing ${secretQuery}`;
        recallService.recall.mockRejectedValueOnce(rawRejection);

        await expect(recall({ query: secretQuery, include: ['session_memory'] })).rejects.toBe(
          rawRejection
        );

        expect(auditedEvents()).toEqual([
          expect.objectContaining({
            event: expect.objectContaining({ action: 'memory_recall', outcome: 'failure' }),
            tags: ['session_memory'],
            user: { target: { id: 'jdoe' } },
            error: {
              code: 'Error',
              message: 'Error',
            },
          }),
        ]);
        expect(JSON.stringify(auditedEvents()[0])).not.toContain(secretQuery);
      });

      it('sanitizes a failed yaml recall without leaking query details', async () => {
        const error = new Error(`yaml recall failed for "${secretQuery}"`);
        recallService.recall.mockRejectedValueOnce(error);

        await expect(
          recall({ query: secretQuery, include: ['session_memory'], format: 'yaml' })
        ).rejects.toBe(error);

        expect(auditedEvents()).toEqual([
          {
            message: 'Failed attempt to recall session_memory',
            event: {
              action: 'memory_recall',
              category: ['database'],
              type: ['access'],
              outcome: 'failure',
            },
            tags: ['session_memory'],
            user: { target: { id: 'jdoe' } },
            error: {
              code: 'Error',
              message: 'Error',
            },
          },
        ]);
        expect(JSON.stringify(auditedEvents()[0])).not.toContain(secretQuery);
      });

      it('sanitizes a failed profile lookup and omits user when userId was omitted', async () => {
        const error = new Error('profile activation failed: internal detail');
        getCurrentProfileId.mockRejectedValueOnce(error);

        await expect(
          recall({ query: secretQuery, include: ['session_events', 'session_memory'] })
        ).rejects.toBe(error);

        expect(auditedEvents()).toEqual([
          {
            message: 'Failed attempt to recall session_events, session_memory',
            event: {
              action: 'memory_recall',
              category: ['database'],
              type: ['access'],
              outcome: 'failure',
            },
            tags: ['session_events', 'session_memory'],
            error: {
              code: 'Error',
              message: 'Error',
            },
          },
        ]);
        expect(auditedEvents()[0]).not.toHaveProperty('user');
        expect(JSON.stringify(auditedEvents()[0])).not.toContain('internal detail');
      });
    });
  });

  describe('telemetry', () => {
    const reportedEvents = () => analyticsService.reportRecall.mock.calls.map(([event]) => event);

    describe('success', () => {
      it.each<[string, Partial<RecallInput>, RecallResponse, RecallStats]>([
        [
          'AI-index-only recall',
          { include: ['ai_index:ops'] },
          recalled,
          {
            tokensReturned: 45,
            candidatesReranked: { total: 6, sessionEvents: 0, sessionMemory: 0, aiIndex: 6 },
            resultsReturned: { total: 2, sessionEvents: 0, sessionMemory: 0, aiIndex: 2 },
          },
        ],
        [
          'session-store recall',
          { include: ['session_events', 'session_memory'] },
          recalled,
          {
            tokensReturned: 128,
            candidatesReranked: { total: 9, sessionEvents: 5, sessionMemory: 4, aiIndex: 0 },
            resultsReturned: { total: 4, sessionEvents: 2, sessionMemory: 2, aiIndex: 0 },
          },
        ],
        [
          'mixed-store recall',
          { include: ['session_events', 'session_memory', 'ai_index:*'] },
          recalled,
          {
            tokensReturned: 310,
            candidatesReranked: { total: 15, sessionEvents: 4, sessionMemory: 3, aiIndex: 8 },
            resultsReturned: { total: 6, sessionEvents: 1, sessionMemory: 2, aiIndex: 3 },
          },
        ],
        [
          'yaml recall',
          { include: ['session_memory', 'ai_index:*'], format: 'yaml' },
          {
            context: 'results:\n  - id: ki-1\n    source: ai_index:ops\n    content: Runbook\n',
            took_ms: 11,
          },
          {
            tokensReturned: 22,
            candidatesReranked: { total: 4, sessionEvents: 0, sessionMemory: 2, aiIndex: 2 },
            resultsReturned: { total: 1, sessionEvents: 0, sessionMemory: 0, aiIndex: 1 },
          },
        ],
      ])(
        'reports one success event with stats for %s',
        async (_label, input, serviceResponse, stats) => {
          recallService.recall.mockResolvedValueOnce(serviceResult(serviceResponse, stats));

          await recall(input);

          expect(reportedEvents()).toEqual([
            {
              outcome: 'success',
              totalMs: expect.any(Number),
              tokensReturned: stats.tokensReturned,
              candidatesReranked: stats.candidatesReranked,
              resultsReturned: stats.resultsReturned,
            },
          ]);
          expect(reportedEvents()[0].totalMs).toBeGreaterThanOrEqual(0);
        }
      );
    });

    describe('failure', () => {
      it('reports Forbidden when read privilege is missing', async () => {
        grantedPrivileges.clear();

        await expect(recall({ include: ['ai_index:*'] })).rejects.toThrow(MemoryForbiddenError);

        expect(reportedEvents()).toEqual([
          { outcome: 'failure', totalMs: expect.any(Number), errorType: 'Forbidden' },
        ]);
      });

      it('reports Forbidden when naming another user without manage memory', async () => {
        await expect(recall({ include: ['session_memory'], userId: 'u_other' })).rejects.toThrow(
          MemoryForbiddenError
        );

        expect(reportedEvents()).toEqual([
          { outcome: 'failure', totalMs: expect.any(Number), errorType: 'Forbidden' },
        ]);
      });

      it('reports Forbidden when caller has no profile and userId is omitted', async () => {
        callerUserId = null;

        await expect(recall({ include: ['ai_index:*'] })).rejects.toThrow(MemoryForbiddenError);

        expect(reportedEvents()).toEqual([
          { outcome: 'failure', totalMs: expect.any(Number), errorType: 'Forbidden' },
        ]);
      });

      it.each<[string, unknown, string]>([
        [
          'an Elasticsearch 429',
          new errors.ResponseError(
            elasticsearchClientMock.createApiResponse({
              statusCode: 429,
              body: { error: { type: 'es_rejected_execution_exception', reason: 'too many' } },
            })
          ),
          'ResponseError',
        ],
        [
          'a throttled readability probe',
          new AiIndexThrottledError('too many requests'),
          'AiIndexThrottledError',
        ],
        [
          'a custom Error name',
          Object.assign(new Error('timed out'), { name: 'TimeoutError' }),
          'TimeoutError',
        ],
        ['a non-Error rejection', 'raw failure string', 'unknown'],
      ])('reports %s as errorType %s', async (_label, failure, expectedErrorType) => {
        recallService.recall.mockRejectedValueOnce(failure);

        await expect(recall({ include: ['ai_index:*'] })).rejects.toBe(failure);

        expect(reportedEvents()).toEqual([
          { outcome: 'failure', totalMs: expect.any(Number), errorType: expectedErrorType },
        ]);
      });
    });

    describe('gating', () => {
      it('reports nothing while Context Engine is turned off', async () => {
        settings = { [CONTEXT_ENGINE_ENABLED_SETTING_ID]: false };

        await expect(recall({ include: ['ai_index:*'] })).rejects.toThrow(
          ContextEngineDisabledError
        );
        await expect(recall({ include: ['session_events'] })).rejects.toThrow(
          ContextEngineDisabledError
        );

        expect(analyticsService.reportRecall).not.toHaveBeenCalled();
      });

      it.each<[RecallInput['include']]>([
        [['session_events']],
        [['session_memory']],
        [['session_events', 'ai_index:*']],
      ])('reports nothing for include %j while memory is turned off', async (include) => {
        settings[CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID] = false;

        await expect(recall({ include })).rejects.toThrow(MemoryDisabledError);
        expect(analyticsService.reportRecall).not.toHaveBeenCalled();
      });

      it('still reports AI-index-only recalls while memory is turned off', async () => {
        settings[CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID] = false;

        await recall({ include: ['ai_index:ops'] });

        expect(reportedEvents()).toEqual([
          {
            outcome: 'success',
            totalMs: expect.any(Number),
            tokensReturned: defaultStats.tokensReturned,
            candidatesReranked: defaultStats.candidatesReranked,
            resultsReturned: defaultStats.resultsReturned,
          },
        ]);
      });

      it('reports nothing when reading settings throws', async () => {
        settings = {};
        await expect(recall({ include: ['ai_index:*'] })).rejects.toThrow(
          `failed to read ${CONTEXT_ENGINE_ENABLED_SETTING_ID}`
        );

        settings = { [CONTEXT_ENGINE_ENABLED_SETTING_ID]: true };
        await expect(recall({ include: ['session_events'] })).rejects.toThrow(
          `failed to read ${CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID}`
        );

        expect(analyticsService.reportRecall).not.toHaveBeenCalled();
      });
    });

    describe('privacy', () => {
      const secretQuery = 'secret-query-canary-9876';
      const secretContent = 'secret-content-canary-4321';
      const secretAttributeKey = 'secret_attr_key_1111';
      const secretAttributeValue = 'secret-attr-val-2222';
      const secretSessionId = 'secret-session-canary-5555';
      const secretUserId = 'secret-user-canary-6666';
      const secretAiIndexId = 'secret-ai-index-canary-7777';

      it('excludes query, content, attributes, session_id, user_id, and ai_index_id on success', async () => {
        grantedPrivileges.add(actionOf(apiPrivileges.manageMemory));
        recallService.recall.mockResolvedValueOnce(
          serviceResult({
            results: [
              {
                id: 'ki-1',
                source: `ai_index:${secretAiIndexId}`,
                content: secretContent,
                attributes: { [secretAttributeKey]: secretAttributeValue },
              },
              {
                id: 'm1',
                session_id: secretSessionId,
                source: 'session_memory',
                date: '2026-11-21T10:00:00.000Z',
                content: secretContent,
                attributes: { [secretAttributeKey]: secretAttributeValue },
              },
            ],
            took_ms: 10,
          })
        );

        await recall({
          query: secretQuery,
          userId: secretUserId,
          include: ['session_memory', `ai_index:${secretAiIndexId}`],
          sessionIds: [secretSessionId],
        });

        expect(reportedEvents()).toHaveLength(1);
        const serialized = JSON.stringify(reportedEvents()[0]);
        expect(serialized).not.toContain(secretQuery);
        expect(serialized).not.toContain(secretContent);
        expect(serialized).not.toContain(secretAttributeKey);
        expect(serialized).not.toContain(secretAttributeValue);
        expect(serialized).not.toContain(secretSessionId);
        expect(serialized).not.toContain(secretUserId);
        expect(serialized).not.toContain(secretAiIndexId);
      });

      it('excludes query, content, attributes, session_id, user_id, and ai_index_id on failure', async () => {
        grantedPrivileges.add(actionOf(apiPrivileges.manageMemory));
        const error = new Error(
          `failed for ${secretQuery} ${secretContent} ${secretAttributeKey}=${secretAttributeValue} ${secretSessionId} ${secretUserId} ${secretAiIndexId}`
        );
        recallService.recall.mockRejectedValueOnce(error);

        await expect(
          recall({
            query: secretQuery,
            userId: secretUserId,
            include: ['session_events', `ai_index:${secretAiIndexId}`],
            sessionIds: [secretSessionId],
          })
        ).rejects.toBe(error);

        expect(reportedEvents()).toHaveLength(1);
        const serialized = JSON.stringify(reportedEvents()[0]);
        expect(serialized).not.toContain(secretQuery);
        expect(serialized).not.toContain(secretContent);
        expect(serialized).not.toContain(secretAttributeKey);
        expect(serialized).not.toContain(secretAttributeValue);
        expect(serialized).not.toContain(secretSessionId);
        expect(serialized).not.toContain(secretUserId);
        expect(serialized).not.toContain(secretAiIndexId);
      });
    });
  });
});
