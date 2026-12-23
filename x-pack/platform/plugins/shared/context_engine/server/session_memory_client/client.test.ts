/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { httpServerMock } from '@kbn/core/server/mocks';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import { MAX_SESSION_MEMORY_FORGET_IDS } from '@kbn/context-engine-common';
import { loggerMock } from '@kbn/logging-mocks';
import {
  CONTEXT_ENGINE_ENABLED_SETTING_ID,
  CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID,
} from '@kbn/management-settings-ids';
import type { CheckPrivilegesPayload } from '@kbn/security-plugin/server';
import { MAX_SESSION_MEMORY_LIST_SIZE } from '../../common/constants';
import { RELATIONSHIP_KI_TYPE } from '../../common/dreaming';
import { apiPrivileges } from '../../common/features';
import { AiIndexNotFoundError, AiIndexWriteForbiddenError } from '../ai_indices/errors';
import { BackgroundWriteTracker } from '../session_memory/background_write_tracker';
import type { SessionEventsService } from '../session_events/types';
import type { SessionMemory, SessionMemoryService } from '../session_memory/types';
import type { MemoryWriteCandidate, SessionMemoryClientDeps } from './client';
import { createSessionMemoryClient } from './client';
import {
  ContextEngineDisabledError,
  MemoryDisabledError,
  MemoryForbiddenError,
  NO_PROFILE_READ_MESSAGE,
  READ_MEMORY_REQUIRED_MESSAGE,
  RememberCapacityError,
  SessionMemoryNotFoundError,
} from './errors';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const flushPromises = () => new Promise((resolve) => setImmediate(resolve));

const actionOf = (privilege: string) => `api:${privilege}`;

const aiIndex = (id: string, managed = false) => ({
  id,
  managed,
  dest: { type: 'data_stream', value: `ai-index-ds-${id}` },
});

type AuthenticatedPrincipal = ReturnType<
  SessionMemoryClientDeps['core']['security']['authc']['getPrincipal']
>;

const serviceAccount: AuthenticatedPrincipal = {
  type: 'service_account',
  serviceAccountId: 'kibana/ops-agent',
  variant: 'stack',
};
const SERVICE_ACCOUNT_USER_ID = 'service_account:kibana/ops-agent';

const userEvent = {
  id: 'evt-1',
  turn_id: 'turn-1',
  event_at: '2026-11-16T09:58:00.000Z',
  type: 'user' as const,
  content: 'Why is checkout slow?',
};

describe('session memory client', () => {
  let settings: Record<string, boolean>;
  let callerUserId: string | null;
  let principal: AuthenticatedPrincipal;
  let grantedPrivileges: Set<string>;
  let notWritableDests: Set<string>;
  let getCurrentProfileId: jest.Mock<Promise<string | null>>;
  let checkPrivileges: jest.Mock;
  let aiIndexService: { get: jest.Mock };
  let esClient: { search: jest.Mock; index: jest.Mock };
  let sessionEvents: jest.Mocked<Pick<SessionEventsService, 'saveEvents'>>;
  let sessionMemory: jest.Mocked<
    Pick<SessionMemoryService, 'get' | 'remember' | 'forget' | 'hasAny' | 'list'>
  >;
  let backgroundWrites: BackgroundWriteTracker;
  let logger: ReturnType<typeof loggerMock.create>;
  let auditLog: jest.Mock;
  let analyticsService: jest.Mocked<SessionMemoryClientDeps['analyticsService']>;

  const createClient = () => {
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
        elasticsearch: { client: { asScoped: () => ({ asCurrentUser: esClient }) } },
        savedObjects: { getScopedClient: jest.fn(() => ({})) },
        uiSettings: {
          asScopedToClient: jest.fn(() => uiSettingsClient),
          globalAsScopedToClient: jest.fn(() => uiSettingsClient),
        },
        userProfile: { getCurrentProfileId },
        security: {
          audit: { asScoped: jest.fn(() => ({ log: auditLog })) },
          authc: { getPrincipal: jest.fn(() => principal) },
        },
      },
      authz: {
        checkPrivilegesDynamicallyWithRequest: jest.fn(() => checkPrivileges),
        actions: { api: { get: actionOf } },
      },
      aiIndexService,
      sessionEvents,
      sessionMemory,
      backgroundWrites,
      analyticsService,
      logger,
    } as unknown as SessionMemoryClientDeps;
    return createSessionMemoryClient(
      deps,
      httpServerMock.createKibanaRequest({ spaceId: 'marketing' })
    );
  };

  const auditedEvents = () => auditLog.mock.calls.map(([event]) => event);
  const savedScope = () => sessionEvents.saveEvents.mock.calls[0][0];
  const savedInput = () => sessionEvents.saveEvents.mock.calls[0][1];

  beforeEach(() => {
    settings = {
      [CONTEXT_ENGINE_ENABLED_SETTING_ID]: true,
      [CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID]: true,
    };
    callerUserId = 'jdoe';
    principal = { type: 'user', username: 'jdoe' };
    grantedPrivileges = new Set([actionOf(apiPrivileges.writeContextEngine)]);
    notWritableDests = new Set();
    getCurrentProfileId = jest.fn(async () => callerUserId);
    checkPrivileges = jest.fn(async (payload: CheckPrivilegesPayload) => ({
      hasAllRequested: false,
      username: 'jdoe',
      privileges: {
        kibana: [payload.kibana ?? []].flat().map((privilege) => ({
          privilege,
          authorized: grantedPrivileges.has(privilege),
        })),
        elasticsearch: {
          cluster: [],
          index: Object.fromEntries(
            Object.entries(payload.elasticsearch?.index ?? {}).map(([name, requested]) => [
              name,
              requested.map((privilege) => ({
                privilege,
                authorized: !notWritableDests.has(name),
              })),
            ])
          ),
        },
      },
    }));
    aiIndexService = { get: jest.fn(async (id: string) => aiIndex(id)) };
    esClient = { search: jest.fn(), index: jest.fn() };
    sessionEvents = {
      saveEvents: jest.fn(async (_scope, { events }) => ({
        results: events.map(({ id }) => ({ id, status: 'created' as const })),
      })),
    };
    sessionMemory = {
      get: jest.fn(async ({ userId }, id) => ({
        id,
        sessionId: 's1',
        userId,
        aiIndexIds: [],
        content: 'existing',
        attributes: {},
        revisedAt: '2026-11-08T09:00:00.000Z',
      })),
      remember: jest.fn(async (_scope, { id }) => ({ id: id ?? 'unused' })),
      forget: jest.fn(),
      hasAny: jest.fn().mockResolvedValue(true),
      list: jest.fn().mockResolvedValue([]),
    };
    logger = loggerMock.create();
    backgroundWrites = new BackgroundWriteTracker({ logger });
    auditLog = jest.fn();
    analyticsService = {
      reportKiWrite: jest.fn(),
      reportRemember: jest.fn(),
      reportSaveEvent: jest.fn(),
      reportForget: jest.fn(),
      reportListMemories: jest.fn(),
    };
  });

  describe('saveEvents', () => {
    const save = (input: Partial<Parameters<ReturnType<typeof createClient>['saveEvents']>[0]>) =>
      createClient().saveEvents({ sessionId: 's1', events: [userEvent], ...input });

    it('throws and audits nothing while Context Engine is turned off in the space', async () => {
      settings[CONTEXT_ENGINE_ENABLED_SETTING_ID] = false;

      await expect(save({})).rejects.toThrow(ContextEngineDisabledError);
      expect(sessionEvents.saveEvents).not.toHaveBeenCalled();
      expect(auditLog).not.toHaveBeenCalled();
    });

    it('reports Context Engine as off without reading the memory setting', async () => {
      settings = { [CONTEXT_ENGINE_ENABLED_SETTING_ID]: false };

      await expect(save({})).rejects.toThrow(ContextEngineDisabledError);
    });

    it('throws and audits nothing while memory is turned off', async () => {
      settings[CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID] = false;

      await expect(save({})).rejects.toThrow(MemoryDisabledError);
      expect(sessionEvents.saveEvents).not.toHaveBeenCalled();
      expect(auditLog).not.toHaveBeenCalled();
    });

    it('saves for the caller in the request space with deduplicated AI indices and returns the results', async () => {
      const response = await save({ aiIndexIds: ['ops', 'sales', 'ops'] });

      expect(savedScope()).toEqual({ space: 'marketing', userId: 'jdoe' });
      expect(savedInput()).toEqual({
        sessionId: 's1',
        aiIndexIds: ['ops', 'sales'],
        events: [userEvent],
      });
      expect(response).toEqual({ results: [{ id: 'evt-1', status: 'created' }] });
    });

    it('checks the Kibana privileges, then write on every backing index', async () => {
      await save({ aiIndexIds: ['ops', 'sales'] });

      expect(aiIndexService.get.mock.calls).toEqual([
        ['ops', 'marketing'],
        ['sales', 'marketing'],
      ]);
      expect(checkPrivileges.mock.calls).toEqual([
        [
          {
            kibana: [
              actionOf(apiPrivileges.writeContextEngine),
              actionOf(apiPrivileges.manageMemory),
            ],
          },
        ],
        [
          {
            elasticsearch: {
              cluster: [],
              index: { 'ai-index-ds-ops': ['write'], 'ai-index-ds-sales': ['write'] },
            },
          },
        ],
      ]);
    });

    it('throws Forbidden and audits it when the caller lacks the write privilege', async () => {
      grantedPrivileges.clear();

      await expect(save({})).rejects.toThrow(
        new MemoryForbiddenError(
          `Writing session memory requires the [${apiPrivileges.writeContextEngine}] privilege.`
        )
      );
      expect(sessionEvents.saveEvents).not.toHaveBeenCalled();
      expect(auditedEvents()).toEqual([
        expect.objectContaining({
          event: expect.objectContaining({ action: 'memory_save_event', outcome: 'failure' }),
          error: expect.objectContaining({ code: 'Forbidden' }),
        }),
      ]);
    });

    describe('target user', () => {
      it('is the caller when userId is left out', async () => {
        await save({});

        expect(savedScope()).toEqual({ space: 'marketing', userId: 'jdoe' });
      });

      it('is the named user with manage memory, without looking up the caller', async () => {
        grantedPrivileges.add(actionOf(apiPrivileges.manageMemory));

        await save({ userId: 'u_other' });

        expect(savedScope()).toEqual({ space: 'marketing', userId: 'u_other' });
        expect(getCurrentProfileId).not.toHaveBeenCalled();
      });

      it('is the caller naming itself, without manage memory', async () => {
        await save({ userId: 'jdoe' });

        expect(savedScope()).toEqual({ space: 'marketing', userId: 'jdoe' });
      });

      it('is the named user when the caller has no profile, with manage memory', async () => {
        callerUserId = null;
        grantedPrivileges.add(actionOf(apiPrivileges.manageMemory));

        await save({ userId: 'u_someone' });

        expect(savedScope()).toEqual({ space: 'marketing', userId: 'u_someone' });
      });

      it('throws Forbidden for a caller without a profile and without userId', async () => {
        callerUserId = null;

        await expect(save({})).rejects.toThrow('The caller has no user profile');
        expect(sessionEvents.saveEvents).not.toHaveBeenCalled();
        expect(auditedEvents()).toEqual([
          expect.objectContaining({
            event: expect.objectContaining({ action: 'memory_save_event', outcome: 'failure' }),
            error: expect.objectContaining({ code: 'Forbidden' }),
          }),
        ]);
        expect(auditedEvents()[0]).not.toHaveProperty('user');
      });

      it('throws Forbidden and audits the target when naming another user without manage memory', async () => {
        await expect(save({ userId: 'u_other' })).rejects.toThrow(apiPrivileges.manageMemory);
        expect(sessionEvents.saveEvents).not.toHaveBeenCalled();
        expect(auditedEvents()).toEqual([
          expect.objectContaining({
            event: expect.objectContaining({ action: 'memory_save_event', outcome: 'failure' }),
            error: expect.objectContaining({ code: 'Forbidden' }),
            user: { target: { id: 'u_other' } },
          }),
        ]);
      });

      it('is the service account when the caller is one, without a user profile', async () => {
        principal = serviceAccount;
        callerUserId = null;

        await save({});

        expect(savedScope()).toEqual({ space: 'marketing', userId: SERVICE_ACCOUNT_USER_ID });
        expect(getCurrentProfileId).not.toHaveBeenCalled();
      });

      it('is the service account naming itself, without manage memory', async () => {
        principal = serviceAccount;

        await save({ userId: SERVICE_ACCOUNT_USER_ID });

        expect(savedScope()).toEqual({ space: 'marketing', userId: SERVICE_ACCOUNT_USER_ID });
      });

      it('throws Forbidden for a service account naming another user without manage memory', async () => {
        principal = serviceAccount;

        await expect(save({ userId: 'jdoe' })).rejects.toThrow(apiPrivileges.manageMemory);
        expect(sessionEvents.saveEvents).not.toHaveBeenCalled();
      });

      it('throws Forbidden for a service account without the write privilege', async () => {
        principal = serviceAccount;
        grantedPrivileges.clear();

        await expect(save({})).rejects.toThrow(MemoryForbiddenError);
        expect(sessionEvents.saveEvents).not.toHaveBeenCalled();
      });

      it('throws Forbidden for an API key without a profile', async () => {
        principal = { type: 'api_key', apiKeyId: 'key-1', variant: 'stack' };
        callerUserId = null;

        await expect(save({})).rejects.toThrow('The caller has no user profile');
        expect(sessionEvents.saveEvents).not.toHaveBeenCalled();
      });

      it('audits and rethrows when looking up the caller fails', async () => {
        getCurrentProfileId.mockRejectedValueOnce(new Error('profile activation failed'));

        await expect(save({})).rejects.toThrow('profile activation failed');
        expect(auditedEvents()).toEqual([
          expect.objectContaining({
            event: expect.objectContaining({ action: 'memory_save_event', outcome: 'failure' }),
            error: { code: 'Error', message: 'profile activation failed' },
          }),
        ]);
      });
    });

    describe('AI indices', () => {
      it('throws AiIndexNotFoundError and audits it when an AI index does not exist', async () => {
        aiIndexService.get.mockRejectedValueOnce(new AiIndexNotFoundError('missing'));

        await expect(save({ aiIndexIds: ['missing'] })).rejects.toThrow(AiIndexNotFoundError);
        expect(sessionEvents.saveEvents).not.toHaveBeenCalled();
        expect(auditedEvents()).toEqual([
          expect.objectContaining({
            event: expect.objectContaining({ action: 'memory_save_event', outcome: 'failure' }),
            error: expect.objectContaining({ code: 'AiIndexNotFoundError' }),
            user: { target: { id: 'jdoe' } },
          }),
        ]);
      });

      it('throws AiIndexWriteForbiddenError when the caller cannot write one backing index', async () => {
        notWritableDests.add('ai-index-ds-sales');

        await expect(save({ aiIndexIds: ['ops', 'sales'] })).rejects.toThrow(
          new AiIndexWriteForbiddenError('sales')
        );
        expect(sessionEvents.saveEvents).not.toHaveBeenCalled();
      });

      it('accepts managed AI indices, alone or mixed with unmanaged ones', async () => {
        aiIndexService.get.mockImplementation(async (id: string) => aiIndex(id, id === 'shared'));

        await expect(save({ aiIndexIds: ['shared'] })).resolves.toBeDefined();
        await expect(save({ aiIndexIds: ['ops', 'shared'] })).resolves.toBeDefined();
        expect(sessionEvents.saveEvents).toHaveBeenCalledTimes(2);
      });

      it('accepts an AI index whose dreaming is turned off', async () => {
        aiIndexService.get.mockImplementation(async (id: string) => ({
          ...aiIndex(id),
          dreaming: { enabled: false, facts: [{ type: 'preference' }] },
        }));

        await expect(save({ aiIndexIds: ['ops'] })).resolves.toBeDefined();
      });

      it('reports a missing AI index before an unwritable one', async () => {
        notWritableDests.add('ai-index-ds-ops');
        aiIndexService.get.mockImplementation(async (id: string) => {
          if (id === 'missing') {
            throw new AiIndexNotFoundError(id);
          }
          return aiIndex(id);
        });

        await expect(save({ aiIndexIds: ['ops', 'missing'] })).rejects.toThrow(
          AiIndexNotFoundError
        );
      });

      it('does not look up AI indices for a caller it rejects, since that can create one', async () => {
        callerUserId = null;

        await expect(save({ aiIndexIds: ['ops'] })).rejects.toThrow(MemoryForbiddenError);
        expect(aiIndexService.get).not.toHaveBeenCalled();
      });

      it('audits and rethrows unexpected errors while checking privileges', async () => {
        checkPrivileges.mockRejectedValueOnce(new Error('es unreachable'));

        await expect(save({ aiIndexIds: ['ops'] })).rejects.toThrow('es unreachable');
        expect(sessionEvents.saveEvents).not.toHaveBeenCalled();
        expect(auditedEvents()).toEqual([
          expect.objectContaining({
            error: { code: 'Error', message: 'es unreachable' },
          }),
        ]);
      });

      it('checks no backing index when no AI index is named', async () => {
        await save({});

        expect(aiIndexService.get).not.toHaveBeenCalled();
        expect(checkPrivileges).toHaveBeenCalledTimes(1);
        expect(savedInput()).toMatchObject({ aiIndexIds: [] });
      });
    });

    describe('audit', () => {
      it('writes one event per call with the target user and the counts', async () => {
        sessionEvents.saveEvents.mockResolvedValueOnce({
          results: [
            { id: 'evt-1', status: 'created' },
            { id: 'evt-2', status: 'failed', error: 'inference failed' },
          ],
        });

        await save({});

        expect(auditedEvents()).toEqual([
          expect.objectContaining({
            message: 'User has saved 1 event(s) of session [id=s1], 1 failed',
            event: expect.objectContaining({ action: 'memory_save_event', outcome: 'success' }),
            user: { target: { id: 'jdoe' } },
            kibana: { saved_object: { type: 'session_events', id: 's1' } },
          }),
        ]);
      });

      it('records failure when every event failed', async () => {
        sessionEvents.saveEvents.mockResolvedValueOnce({
          results: [{ id: 'evt-1', status: 'failed', error: 'inference failed' }],
        });

        await save({});

        expect(auditedEvents()).toEqual([
          expect.objectContaining({
            message: 'Failed to save 1 event(s) of session [id=s1]',
            event: expect.objectContaining({ outcome: 'failure' }),
          }),
        ]);
      });

      it('records a failed write and rethrows it unchanged', async () => {
        const tooManyRequests = new errors.ResponseError(
          elasticsearchClientMock.createApiResponse({ statusCode: 429, body: {} })
        );
        sessionEvents.saveEvents.mockRejectedValueOnce(tooManyRequests);

        await expect(save({})).rejects.toBe(tooManyRequests);
        expect(auditedEvents()).toEqual([
          expect.objectContaining({
            event: expect.objectContaining({ action: 'memory_save_event', outcome: 'failure' }),
          }),
        ]);
      });
    });

    describe('telemetry', () => {
      it('reports the saved and failed counts', async () => {
        sessionEvents.saveEvents.mockResolvedValueOnce({
          results: [
            { id: 'evt-1', status: 'created' },
            { id: 'evt-2', status: 'failed', error: 'inference failed' },
          ],
        });

        await save({});

        expect(analyticsService.reportSaveEvent.mock.calls).toEqual([
          [{ outcome: 'success', totalMs: expect.any(Number), eventsSaved: 1, eventsFailed: 1 }],
        ]);
      });

      it('reports a failed call with the error type', async () => {
        sessionEvents.saveEvents.mockRejectedValueOnce(
          new errors.ResponseError(
            elasticsearchClientMock.createApiResponse({ statusCode: 429, body: {} })
          )
        );

        await expect(save({})).rejects.toThrow();

        expect(analyticsService.reportSaveEvent.mock.calls).toEqual([
          [{ outcome: 'failure', totalMs: expect.any(Number), errorType: 'ResponseError' }],
        ]);
      });

      it('reports nothing while Context Engine is turned off', async () => {
        settings[CONTEXT_ENGINE_ENABLED_SETTING_ID] = false;

        await expect(save({})).rejects.toThrow(ContextEngineDisabledError);

        expect(analyticsService.reportSaveEvent).not.toHaveBeenCalled();
      });
    });
  });

  describe('remember', () => {
    const input = {
      sessionId: 's1',
      content: 'Root cause is a connection pool limit.',
      attributes: { incident: 'INC-4211' },
    };
    const remember = (overrides: Record<string, unknown> = {}) =>
      createClient().remember({ ...input, ...overrides });
    const remembered = () => sessionMemory.remember.mock.calls[0];

    it('accepts a managed AI index', async () => {
      aiIndexService.get.mockImplementation(async (id: string) => aiIndex(id, true));

      await remember({ aiIndexIds: ['shared'] });

      expect(remembered()[1]).toEqual(expect.objectContaining({ aiIndexIds: ['shared'] }));
    });

    it('passes when the memory happened to the session memory service', async () => {
      await remember({ occurredAt: '2023-01-08T10:00:00+01:00' });

      expect(remembered()[1]).toEqual(
        expect.objectContaining({ occurredAt: '2023-01-08T10:00:00+01:00' })
      );
    });

    it('remembers in the background under a generated id with deduplicated AI indices', async () => {
      const { id } = await remember({ aiIndexIds: ['ops-memory', 'ops-memory'] });

      expect(id).toMatch(UUID_PATTERN);
      expect(remembered()).toEqual([
        { space: 'marketing', userId: 'jdoe' },
        {
          id,
          sessionId: 's1',
          content: input.content,
          aiIndexIds: ['ops-memory'],
          attributes: input.attributes,
        },
      ]);
    });

    it('remembers for the service account when the caller is one', async () => {
      principal = serviceAccount;
      callerUserId = null;

      await remember();

      expect(remembered()[0]).toEqual({ space: 'marketing', userId: SERVICE_ACCOUNT_USER_ID });
    });

    it('revises an existing memory and returns its id', async () => {
      await expect(remember({ id: 'm1' })).resolves.toEqual({ id: 'm1' });

      expect(sessionMemory.get).toHaveBeenCalledWith({ space: 'marketing', userId: 'jdoe' }, 'm1');
      expect(remembered()[1]).toMatchObject({ id: 'm1' });
    });

    const revisedMemory = (occurredAt: string): SessionMemory => ({
      id: 'm1',
      sessionId: 's1',
      userId: 'jdoe',
      aiIndexIds: [],
      content: 'existing',
      attributes: {},
      occurredAt,
      revisedAt: '2026-11-08T09:00:00.000Z',
    });

    it('keeps the date of the memory it revises when the revision sends none', async () => {
      sessionMemory.get.mockResolvedValueOnce(revisedMemory('2023-01-08T09:00:00.000Z'));

      await remember({ id: 'm1' });

      expect(remembered()[1]).toEqual(
        expect.objectContaining({ occurredAt: '2023-01-08T09:00:00.000Z' })
      );
    });

    it('uses the date a revision sends over the one of the memory it revises', async () => {
      sessionMemory.get.mockResolvedValueOnce(revisedMemory('2023-01-08T09:00:00.000Z'));

      await remember({ id: 'm1', occurredAt: '2024-02-01T00:00:00.000Z' });

      expect(remembered()[1]).toEqual(
        expect.objectContaining({ occurredAt: '2024-02-01T00:00:00.000Z' })
      );
    });

    it('does not look up the memory when no id is given', async () => {
      await remember();

      expect(sessionMemory.get).not.toHaveBeenCalled();
    });

    it('throws and audits nothing while memory is turned off', async () => {
      settings[CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID] = false;

      await expect(remember()).rejects.toThrow(MemoryDisabledError);
      expect(auditLog).not.toHaveBeenCalled();
    });

    it('throws SessionMemoryNotFoundError and audits it when revising a missing id', async () => {
      sessionMemory.get.mockResolvedValueOnce(undefined);

      await expect(remember({ id: 'missing-id' })).rejects.toThrow(SessionMemoryNotFoundError);
      expect(sessionMemory.remember).not.toHaveBeenCalled();
      expect(auditedEvents()).toEqual([
        expect.objectContaining({
          event: expect.objectContaining({
            action: 'memory_remember',
            type: ['change'],
            outcome: 'failure',
          }),
          error: { code: 'NotFound', message: "Session memory 'missing-id' not found" },
          user: { target: { id: 'jdoe' } },
          kibana: { saved_object: { type: 'session_memory', id: 'missing-id' } },
        }),
      ]);
    });

    it('audits and rethrows when looking up a revision fails', async () => {
      sessionMemory.get.mockRejectedValueOnce(new Error('search failed'));

      await expect(remember({ id: 'm1' })).rejects.toThrow('search failed');
      expect(auditedEvents()).toEqual([
        expect.objectContaining({ error: { code: 'Error', message: 'search failed' } }),
      ]);
    });

    it('audits a rejected caller without a user, keeping the memory id', async () => {
      callerUserId = null;

      await expect(remember({ id: 'm1' })).rejects.toThrow(MemoryForbiddenError);
      expect(auditedEvents()).toEqual([
        expect.objectContaining({
          event: expect.objectContaining({ type: ['change'], outcome: 'failure' }),
          error: expect.objectContaining({ code: 'Forbidden' }),
          kibana: { saved_object: { type: 'session_memory', id: 'm1' } },
        }),
      ]);
      expect(auditedEvents()[0]).not.toHaveProperty('user');
    });

    it('audits a missing AI index without a memory id when none was given', async () => {
      aiIndexService.get.mockRejectedValueOnce(new AiIndexNotFoundError('ops-memory'));

      await expect(remember({ aiIndexIds: ['ops-memory'] })).rejects.toThrow(AiIndexNotFoundError);
      expect(auditedEvents()).toEqual([
        expect.objectContaining({
          message: 'Failed attempt to remember session memory of session [id=s1]',
          user: { target: { id: 'jdoe' } },
        }),
      ]);
      expect(auditedEvents()[0]).not.toHaveProperty('kibana');
    });

    describe('audit of the write', () => {
      let finishWrite: () => void;

      beforeEach(() => {
        sessionMemory.remember.mockReturnValueOnce(
          new Promise((resolve) => {
            finishWrite = () => resolve({ id: 'unused' });
          })
        );
      });

      it('writes the success event only once the write has finished', async () => {
        const { id } = await remember();
        await flushPromises();

        expect(auditLog).not.toHaveBeenCalled();

        finishWrite();
        await flushPromises();

        expect(auditedEvents()).toEqual([
          expect.objectContaining({
            message: `User has remembered session memory [id=${id}] of session [id=s1]`,
            event: expect.objectContaining({
              action: 'memory_remember',
              type: ['creation'],
              outcome: 'success',
            }),
            user: { target: { id: 'jdoe' } },
            kibana: { saved_object: { type: 'session_memory', id } },
          }),
        ]);
      });

      it('records a revision as a change', async () => {
        await remember({ id: 'm1' });
        finishWrite();
        await flushPromises();

        expect(auditLog).toHaveBeenCalledWith(
          expect.objectContaining({
            event: expect.objectContaining({ type: ['change'], outcome: 'success' }),
            kibana: { saved_object: { type: 'session_memory', id: 'm1' } },
          })
        );
      });
    });

    describe('a failed write', () => {
      const rememberAndSettle = async () => {
        const unhandled = jest.fn();
        process.on('unhandledRejection', unhandled);
        try {
          const { id } = await remember();
          await flushPromises();
          return { id, unhandled };
        } finally {
          process.off('unhandledRejection', unhandled);
        }
      };

      it('logs only the error name with the memory id, audits it, and leaves no unhandled rejection', async () => {
        sessionMemory.remember.mockRejectedValueOnce(
          Object.assign(new Error('contains secret memory content'), { name: 'TimeoutError' })
        );

        const { id, unhandled } = await rememberAndSettle();

        expect(unhandled).not.toHaveBeenCalled();
        expect(logger.error).toHaveBeenCalledWith(
          `Failed to remember session memory [id=${id}]: TimeoutError`
        );
        expect(auditedEvents()).toEqual([
          expect.objectContaining({
            message: `Failed attempt to remember session memory [id=${id}] of session [id=s1]`,
            event: expect.objectContaining({ action: 'memory_remember', outcome: 'failure' }),
            error: { code: 'TimeoutError', message: 'TimeoutError' },
          }),
        ]);
      });

      it('logs a ResponseError status and exception type without its reason or body', async () => {
        sessionMemory.remember.mockRejectedValueOnce(
          new errors.ResponseError(
            elasticsearchClientMock.createApiResponse({
              statusCode: 400,
              body: {
                error: {
                  type: 'strict_dynamic_mapping_exception',
                  reason: "Preview of field's value: 'top-secret memory content'",
                },
              },
            })
          )
        );

        const { id } = await rememberAndSettle();

        expect(logger.error).toHaveBeenCalledWith(
          `Failed to remember session memory [id=${id}]: ResponseError (status 400, strict_dynamic_mapping_exception)`
        );
        expect(auditedEvents()).toEqual([
          expect.objectContaining({
            error: {
              code: 'ResponseError',
              message: 'ResponseError (status 400, strict_dynamic_mapping_exception)',
            },
          }),
        ]);
      });

      it('leaves an exception type that is not a plain identifier out of the log', async () => {
        sessionMemory.remember.mockRejectedValueOnce(
          new errors.ResponseError(
            elasticsearchClientMock.createApiResponse({
              statusCode: 400,
              body: { error: { type: "Preview of field's value: 'top-secret memory content'" } },
            })
          )
        );

        const { id } = await rememberAndSettle();

        expect(logger.error).toHaveBeenCalledWith(
          `Failed to remember session memory [id=${id}]: ResponseError (status 400)`
        );
      });

      it('logs and audits a non-Error rejection without the rejected value', async () => {
        sessionMemory.remember.mockRejectedValueOnce('raw rejection with secret content');

        const { id, unhandled } = await rememberAndSettle();

        expect(unhandled).not.toHaveBeenCalled();
        expect(logger.error).toHaveBeenCalledWith(
          `Failed to remember session memory [id=${id}]: Error`
        );
        expect(auditedEvents()).toEqual([
          expect.objectContaining({ error: { code: 'Error', message: 'Error' } }),
        ]);
      });
    });

    describe('backpressure and shutdown', () => {
      it('throws RememberCapacityError and audits it while at the in-flight limit', async () => {
        backgroundWrites = new BackgroundWriteTracker({ maxInFlight: 1, logger });
        let finishFirst!: () => void;
        sessionMemory.remember.mockReturnValueOnce(
          new Promise((resolve) => {
            finishFirst = () => resolve({ id: 'm1' });
          })
        );

        await remember({ id: 'm1' });
        await expect(remember({ id: 'm2' })).rejects.toThrow(RememberCapacityError);

        expect(sessionMemory.remember).toHaveBeenCalledTimes(1);
        expect(auditedEvents()).toEqual([
          expect.objectContaining({
            event: expect.objectContaining({ action: 'memory_remember', outcome: 'failure' }),
            error: expect.objectContaining({ code: 'TooManyRequests' }),
            user: { target: { id: 'jdoe' } },
            kibana: { saved_object: { type: 'session_memory', id: 'm2' } },
          }),
        ]);

        finishFirst();
        await flushPromises();

        await expect(remember({ id: 'm3' })).resolves.toEqual({ id: 'm3' });
      });

      it('throws RememberCapacityError while draining on shutdown', async () => {
        let finishPending!: () => void;
        sessionMemory.remember.mockReturnValueOnce(
          new Promise((resolve) => {
            finishPending = () => resolve({ id: 'm1' });
          })
        );

        await remember({ id: 'm1' });
        const drainPromise = backgroundWrites.drain();

        await expect(remember()).rejects.toThrow(RememberCapacityError);
        expect(sessionMemory.remember).toHaveBeenCalledTimes(1);
        expect(auditedEvents()[0]).not.toHaveProperty('kibana');

        finishPending();
        await drainPromise;
      });
    });

    describe('telemetry', () => {
      it('reports success only once the write has finished', async () => {
        let finishWrite!: () => void;
        sessionMemory.remember.mockReturnValueOnce(
          new Promise((resolve) => {
            finishWrite = () => resolve({ id: 'unused' });
          })
        );

        await remember();
        await flushPromises();

        expect(analyticsService.reportRemember).not.toHaveBeenCalled();

        finishWrite();
        await flushPromises();

        expect(analyticsService.reportRemember.mock.calls).toEqual([
          [{ outcome: 'success', totalMs: expect.any(Number), operation: 'create' }],
        ]);
      });

      it('reports a failed write with the error type', async () => {
        sessionMemory.remember.mockRejectedValueOnce(
          Object.assign(new Error('contains secret memory content'), { name: 'TimeoutError' })
        );

        await remember({ id: 'm1' });
        await flushPromises();

        expect(analyticsService.reportRemember.mock.calls).toEqual([
          [
            {
              outcome: 'failure',
              totalMs: expect.any(Number),
              operation: 'revise',
              errorType: 'TimeoutError',
            },
          ],
        ]);
      });

      it('reports a rejected call', async () => {
        sessionMemory.get.mockResolvedValueOnce(undefined);

        await expect(remember({ id: 'missing-id' })).rejects.toThrow(SessionMemoryNotFoundError);

        expect(analyticsService.reportRemember.mock.calls).toEqual([
          [
            {
              outcome: 'failure',
              totalMs: expect.any(Number),
              operation: 'revise',
              errorType: 'NotFound',
            },
          ],
        ]);
      });

      it('reports nothing while memory is turned off', async () => {
        settings[CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID] = false;

        await expect(remember()).rejects.toThrow(MemoryDisabledError);

        expect(analyticsService.reportRemember).not.toHaveBeenCalled();
      });

      it('reports a call rejected at the in-flight limit', async () => {
        backgroundWrites = new BackgroundWriteTracker({ maxInFlight: 0, logger });

        await expect(remember()).rejects.toThrow(RememberCapacityError);

        expect(analyticsService.reportRemember.mock.calls).toEqual([
          [
            {
              outcome: 'failure',
              totalMs: expect.any(Number),
              operation: 'create',
              errorType: 'TooManyRequests',
            },
          ],
        ]);
      });
    });
  });

  describe('forget', () => {
    const memory = (id: string) => ({ source: 'session_memory' as const, id });
    const forget = ({ userId, ids }: { userId?: string; ids: string[] }) =>
      createClient().forget({ userId, items: ids.map(memory) });
    const ki = { source: 'ai_index:ops', id: 'a' } as const;
    const otherKi = { source: 'ai_index:other', id: 'a' } as const;

    const kiHit = (deleted = false, id: string = ki.id) => ({
      hits: {
        hits: [
          {
            _index: '.ds-ai-index-ds-ops-000001',
            _id: 'doc',
            _source: {
              id,
              type: 'document',
              governance: { lifecycle: { status: deleted ? 'deleted' : 'active' } },
            },
          },
        ],
      },
    });

    it('returns each source and id once in first-seen order and audits only the requested operations', async () => {
      sessionMemory.forget.mockResolvedValue([
        { id: 'a', outcome: 'forgotten' },
        { id: 'b', outcome: 'not_found' },
      ]);
      esClient.search.mockImplementation(async ({ index }) => kiHit(index === 'ai-index-ds-other'));

      await expect(
        createClient().forget({
          items: [ki, memory('a'), ki, otherKi, memory('b'), memory('a')],
        })
      ).resolves.toEqual([
        { ...ki, outcome: 'forgotten' },
        { ...memory('a'), outcome: 'forgotten' },
        { ...otherKi, outcome: 'already_forgotten' },
        { ...memory('b'), outcome: 'not_found' },
      ]);
      expect(sessionMemory.forget).toHaveBeenCalledTimes(1);
      expect(sessionMemory.forget).toHaveBeenCalledWith({ space: 'marketing', userId: 'jdoe' }, [
        'a',
        'b',
      ]);
      expect(aiIndexService.get).toHaveBeenCalledWith('ops', 'marketing');
      expect(esClient.index).toHaveBeenCalledTimes(1);
      expect(esClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          index: 'ai-index-ds-ops',
          document: expect.objectContaining({
            id: 'a',
            governance: expect.objectContaining({ lifecycle: { status: 'deleted' } }),
          }),
        }),
        expect.anything()
      );
      expect(
        auditedEvents()
          .map(({ event }) => event.action)
          .sort()
      ).toEqual(['ki_delete', 'ki_delete', 'memory_forget', 'memory_forget']);
      expect(analyticsService.reportForget).toHaveBeenCalledWith(
        expect.objectContaining({
          memoriesForgotten: 2,
          memoriesAlreadyForgotten: 1,
          memoriesNotFound: 1,
          memoriesFailed: 0,
        })
      );
    });

    it('finishes each delete in an index before the next, even across interleaved memories', async () => {
      const nextKi = { ...ki, id: 'b' };
      const completed: string[] = [];
      esClient.search.mockResolvedValueOnce(kiHit()).mockResolvedValueOnce(kiHit(false, 'b'));
      esClient.index.mockImplementation(async ({ document }) => {
        if (document.id === ki.id) {
          await flushPromises();
        }
        completed.push(document.id);
      });
      sessionMemory.forget.mockResolvedValue([{ id: 'b', outcome: 'not_found' }]);

      await expect(createClient().forget({ items: [ki, memory('b'), nextKi] })).resolves.toEqual([
        { ...ki, outcome: 'forgotten' },
        { ...memory('b'), outcome: 'not_found' },
        { ...nextKi, outcome: 'forgotten' },
      ]);
      expect(completed).toEqual(['a', 'b']);
      expect(aiIndexService.get).toHaveBeenCalledTimes(1);
    });

    it('does not report a successful retry for a read-only caller', async () => {
      notWritableDests.add('ai-index-ds-ops');
      esClient.search.mockResolvedValueOnce(kiHit(true));
      await expect(createClient().forget({ items: [ki] })).resolves.toEqual([
        { ...ki, outcome: 'not_found' },
      ]);
      expect(esClient.index).not.toHaveBeenCalled();
      expect(auditedEvents()).toMatchObject([
        { event: { action: 'ki_delete', outcome: 'failure' } },
      ]);
    });

    it('does not require a profile, manage_memory or enabled memory for KI deletion', async () => {
      callerUserId = null;
      settings[CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID] = false;
      esClient.search.mockResolvedValueOnce(kiHit());
      await expect(createClient().forget({ userId: 'other', items: [ki] })).resolves.toEqual([
        { ...ki, outcome: 'forgotten' },
      ]);
      expect(getCurrentProfileId).not.toHaveBeenCalled();
      expect(sessionMemory.forget).not.toHaveBeenCalled();
    });

    it('requires contextEngine:write for a KI-only request before looking up the index', async () => {
      grantedPrivileges.clear();
      await expect(createClient().forget({ items: [ki] })).rejects.toThrow(MemoryForbiddenError);
      expect(aiIndexService.get).not.toHaveBeenCalled();
      expect(esClient.search).not.toHaveBeenCalled();
    });

    it('checks the session owner before any mixed-batch writes', async () => {
      await expect(
        createClient().forget({ userId: 'other', items: [ki, memory('a')] })
      ).rejects.toThrow(MemoryForbiddenError);
      expect(sessionMemory.forget).not.toHaveBeenCalled();
      expect(aiIndexService.get).not.toHaveBeenCalled();
      expect(esClient.index).not.toHaveBeenCalled();
    });

    it('audits linked relationships and reports deleted KIs without writing them again', async () => {
      const entity = {
        ...kiHit(true).hits.hits[0],
        _source: {
          id: 'a',
          type: 'entity.customer',
          governance: { lifecycle: { status: 'deleted' } },
        },
      };
      esClient.search
        .mockResolvedValueOnce({ hits: { hits: [entity] } })
        .mockResolvedValueOnce({
          hits: {
            hits: [
              {
                sort: ['rel'],
                inner_hits: { latest: { hits: { hits: [{ _source: { id: 'rel' } }] } } },
              },
            ],
          },
        })
        .mockResolvedValueOnce({
          hits: {
            hits: [
              {
                _index: entity._index,
                _id: 'r',
                _source: { id: 'rel', type: RELATIONSHIP_KI_TYPE },
              },
            ],
          },
        });
      await expect(createClient().forget({ items: [ki, ki] })).resolves.toEqual([
        { ...ki, outcome: 'already_forgotten' },
      ]);
      expect(esClient.index).toHaveBeenCalledTimes(1);
      expect(esClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({
            id: 'rel',
            governance: expect.objectContaining({ lifecycle: { status: 'deleted' } }),
          }),
        }),
        expect.anything()
      );
      expect(
        auditedEvents().map(({ event, kibana }) => [event.action, kibana.saved_object.id])
      ).toEqual([
        ['ki_delete', 'a'],
        ['ki_delete', 'rel'],
      ]);
    });

    it('checks the submitted item count before deduplication or writes', async () => {
      const items = Array.from({ length: MAX_SESSION_MEMORY_FORGET_IDS + 1 }, () => ki);
      await expect(createClient().forget({ items })).rejects.toThrow();
      expect(aiIndexService.get).not.toHaveBeenCalled();
    });

    it('rejects wildcard sources before writing any part of an in-process request', async () => {
      await expect(
        createClient().forget({ items: [memory('a'), ki, { source: 'ai_index:*', id: 'b' }] })
      ).rejects.toThrow();
      expect(sessionMemory.forget).not.toHaveBeenCalled();
      expect(aiIndexService.get).not.toHaveBeenCalled();
    });

    it('hides inaccessible and missing indices, reports a write failure and continues the batch', async () => {
      const missing = { source: 'ai_index:missing', id: 'm' } as const;
      aiIndexService.get.mockImplementation(async (id: string) => {
        if (id === 'missing') {
          throw new AiIndexNotFoundError(id);
        }
        return aiIndex(id);
      });
      esClient.search.mockImplementation(async ({ index }) => {
        if (index === 'ai-index-ds-ops') {
          throw new errors.ResponseError(
            elasticsearchClientMock.createApiResponse({ statusCode: 403, body: {} })
          );
        }
        return kiHit();
      });
      esClient.index.mockRejectedValueOnce(new Error('sensitive Elasticsearch details'));
      sessionMemory.forget.mockResolvedValue([{ id: 'a', outcome: 'forgotten' }]);
      await expect(
        createClient().forget({ items: [missing, ki, otherKi, memory('a')] })
      ).resolves.toEqual([
        { ...missing, outcome: 'not_found' },
        { ...ki, outcome: 'not_found' },
        { ...otherKi, outcome: 'failed', error: expect.not.stringContaining('sensitive') },
        { ...memory('a'), outcome: 'forgotten' },
      ]);
      expect(
        auditedEvents().filter(
          ({ event }) => event.action === 'ki_delete' && event.outcome === 'failure'
        )
      ).toHaveLength(3);
      expect(logger.error).toHaveBeenCalledWith(
        'Failed to forget KI [source=ai_index:other, id=a]: Error'
      );
    });

    it('still forgets KIs when the session store fails', async () => {
      sessionMemory.forget.mockRejectedValue(new Error('sensitive store details'));
      esClient.search.mockResolvedValueOnce(kiHit());
      await expect(createClient().forget({ items: [memory('a'), ki] })).resolves.toEqual([
        { ...memory('a'), outcome: 'failed', error: expect.not.stringContaining('sensitive') },
        { ...ki, outcome: 'forgotten' },
      ]);
      expect(logger.error).toHaveBeenCalledWith(
        'Failed to forget session memories [count=1]: Error'
      );
    });

    it('throws and audits nothing while Context Engine is turned off in the space', async () => {
      settings[CONTEXT_ENGINE_ENABLED_SETTING_ID] = false;

      await expect(forget({ ids: ['m1'] })).rejects.toThrow(ContextEngineDisabledError);
      expect(sessionMemory.forget).not.toHaveBeenCalled();
      expect(auditLog).not.toHaveBeenCalled();
    });

    it('still forgets while memory is turned off', async () => {
      settings[CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID] = false;
      sessionMemory.forget.mockResolvedValue([{ id: 'a', outcome: 'forgotten' }]);

      await expect(forget({ ids: ['a'] })).resolves.toEqual([
        { ...memory('a'), outcome: 'forgotten' },
      ]);
      expect(sessionMemory.forget).toHaveBeenCalledWith({ space: 'marketing', userId: 'jdoe' }, [
        'a',
      ]);
    });

    it('forgets each unique id and audits each once, recording not_found and failed as failures', async () => {
      const results = [
        { id: 'a', outcome: 'forgotten' as const },
        { id: 'b', outcome: 'already_forgotten' as const },
        { id: 'c', outcome: 'not_found' as const },
        { id: 'd', outcome: 'failed' as const, error: 'tombstone rejected' },
      ];
      sessionMemory.forget.mockResolvedValue(results);

      await expect(forget({ userId: 'jdoe', ids: ['a', 'b', 'c', 'd', 'a'] })).resolves.toEqual(
        results.map((result) => ({ ...result, source: 'session_memory' }))
      );

      expect(sessionMemory.forget).toHaveBeenCalledWith({ space: 'marketing', userId: 'jdoe' }, [
        'a',
        'b',
        'c',
        'd',
      ]);
      expect(auditedEvents()).toEqual([
        expect.objectContaining({
          message: 'User has forgotten session memory [id=a] of user [id=jdoe]',
          event: expect.objectContaining({ action: 'memory_forget', outcome: 'success' }),
          user: { target: { id: 'jdoe' } },
        }),
        expect.objectContaining({
          event: expect.objectContaining({ outcome: 'success' }),
          kibana: { saved_object: { type: 'session_memory', id: 'b' } },
        }),
        expect.objectContaining({
          event: expect.objectContaining({ outcome: 'failure' }),
          error: expect.objectContaining({ code: 'not_found' }),
        }),
        expect.objectContaining({
          event: expect.objectContaining({ outcome: 'failure' }),
          error: { code: 'failed', message: 'tombstone rejected' },
        }),
      ]);
    });

    it('forgets for another user with manage memory, even when the caller has no profile', async () => {
      callerUserId = null;
      grantedPrivileges.add(actionOf(apiPrivileges.manageMemory));
      sessionMemory.forget.mockResolvedValue([{ id: 'a', outcome: 'forgotten' }]);

      await forget({ userId: 'other', ids: ['a'] });

      expect(sessionMemory.forget).toHaveBeenCalledWith({ space: 'marketing', userId: 'other' }, [
        'a',
      ]);
    });

    it('forgets for the service account when the caller is one', async () => {
      principal = serviceAccount;
      callerUserId = null;
      sessionMemory.forget.mockResolvedValue([{ id: 'a', outcome: 'forgotten' }]);

      await forget({ ids: ['a'] });

      expect(sessionMemory.forget).toHaveBeenCalledWith(
        { space: 'marketing', userId: SERVICE_ACCOUNT_USER_ID },
        ['a']
      );
    });

    it('throws Forbidden and audits every unique id for a caller without a profile', async () => {
      callerUserId = null;

      await expect(forget({ ids: ['a', 'b', 'a'] })).rejects.toThrow(
        'The caller has no user profile'
      );
      expect(sessionMemory.forget).not.toHaveBeenCalled();
      expect(auditedEvents()).toEqual([
        expect.objectContaining({
          message: 'Failed attempt to forget session memory [id=a]',
          error: expect.objectContaining({ code: 'Forbidden' }),
        }),
        expect.objectContaining({
          message: 'Failed attempt to forget session memory [id=b]',
          error: expect.objectContaining({ code: 'Forbidden' }),
        }),
      ]);
    });

    it('throws Forbidden and audits the target when naming another user without manage memory', async () => {
      await expect(forget({ userId: 'other', ids: ['a'] })).rejects.toThrow(
        apiPrivileges.manageMemory
      );
      expect(auditedEvents()).toEqual([
        expect.objectContaining({
          error: expect.objectContaining({ code: 'Forbidden' }),
          user: { target: { id: 'other' } },
        }),
      ]);
    });

    it('audits a failure for every id and rethrows when the service throws', async () => {
      const error = new Error('shard unavailable');
      sessionMemory.forget.mockRejectedValue(error);

      await expect(forget({ userId: 'jdoe', ids: ['a', 'b', 'a'] })).rejects.toBe(error);
      expect(auditedEvents()).toEqual([
        expect.objectContaining({
          error: { code: 'Error', message: 'shard unavailable' },
          user: { target: { id: 'jdoe' } },
          kibana: { saved_object: { type: 'session_memory', id: 'a' } },
        }),
        expect.objectContaining({
          error: { code: 'Error', message: 'shard unavailable' },
          kibana: { saved_object: { type: 'session_memory', id: 'b' } },
        }),
      ]);
    });

    describe('telemetry', () => {
      it('reports the count of each outcome', async () => {
        sessionMemory.forget.mockResolvedValue([
          { id: 'a', outcome: 'forgotten' },
          { id: 'b', outcome: 'forgotten' },
          { id: 'c', outcome: 'already_forgotten' },
          { id: 'd', outcome: 'not_found' },
          { id: 'e', outcome: 'failed', error: 'tombstone rejected' },
        ]);

        await forget({ ids: ['a', 'b', 'c', 'd', 'e'] });

        expect(analyticsService.reportForget.mock.calls).toEqual([
          [
            {
              outcome: 'success',
              totalMs: expect.any(Number),
              memoriesForgotten: 2,
              memoriesAlreadyForgotten: 1,
              memoriesNotFound: 1,
              memoriesFailed: 1,
            },
          ],
        ]);
      });

      it('reports a failed call with the error type', async () => {
        sessionMemory.forget.mockRejectedValue(new Error('shard unavailable'));

        await expect(forget({ ids: ['a'] })).rejects.toThrow('shard unavailable');

        expect(analyticsService.reportForget.mock.calls).toEqual([
          [{ outcome: 'failure', totalMs: expect.any(Number), errorType: 'Error' }],
        ]);
      });

      it('reports nothing while Context Engine is turned off', async () => {
        settings[CONTEXT_ENGINE_ENABLED_SETTING_ID] = false;

        await expect(forget({ ids: ['a'] })).rejects.toThrow(ContextEngineDisabledError);

        expect(analyticsService.reportForget).not.toHaveBeenCalled();
      });

      it('still reports while memory is turned off', async () => {
        settings[CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID] = false;
        sessionMemory.forget.mockResolvedValue([{ id: 'a', outcome: 'forgotten' }]);

        await forget({ ids: ['a'] });

        expect(analyticsService.reportForget.mock.calls).toEqual([
          [
            {
              outcome: 'success',
              totalMs: expect.any(Number),
              memoriesForgotten: 1,
              memoriesAlreadyForgotten: 0,
              memoriesNotFound: 0,
              memoriesFailed: 0,
            },
          ],
        ]);
      });
    });
  });

  describe('listMemories', () => {
    beforeEach(() => {
      grantedPrivileges = new Set([actionOf(apiPrivileges.readContextEngine)]);
    });

    it("lists the caller's memories in the request space, with only the read privilege", async () => {
      await createClient().listMemories({ sessionId: 's-1' });

      expect(sessionMemory.list).toHaveBeenCalledWith(
        { space: 'marketing', userId: 'jdoe' },
        { size: MAX_SESSION_MEMORY_LIST_SIZE, sessionId: 's-1' }
      );
      expect(auditLog).toHaveBeenCalledTimes(1);
      expect(auditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'User has listed the session memories of session [id=s-1]',
          event: expect.objectContaining({
            action: 'memory_list',
            type: ['access'],
            outcome: 'success',
          }),
          user: { target: { id: 'jdoe' } },
        })
      );
    });

    it('audits a list that was refused or failed, without the reason Elasticsearch gave', async () => {
      await expect(createClient().listMemories({ userId: 'u_other' })).rejects.toThrow(
        apiPrivileges.manageMemory
      );
      expect(auditLog).toHaveBeenLastCalledWith(
        expect.objectContaining({
          message: 'Failed attempt to list session memories',
          event: expect.objectContaining({ action: 'memory_list', outcome: 'failure' }),
          user: { target: { id: 'u_other' } },
          error: expect.objectContaining({
            code: 'Forbidden',
            message: expect.stringContaining(apiPrivileges.manageMemory),
          }),
        })
      );

      sessionMemory.list.mockRejectedValueOnce(new Error('shard [3] of a hidden index failed'));
      await expect(createClient().listMemories()).rejects.toThrow('shard [3]');
      expect(auditLog).toHaveBeenLastCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({ action: 'memory_list', outcome: 'failure' }),
          error: { code: 'Error', message: 'Error' },
        })
      );
    });

    it('lists for another user only with manage_memory', async () => {
      await expect(createClient().listMemories({ userId: 'u_other' })).rejects.toThrow(
        apiPrivileges.manageMemory
      );
      expect(sessionMemory.list).not.toHaveBeenCalled();

      grantedPrivileges.add(actionOf(apiPrivileges.manageMemory));
      await createClient().listMemories({ userId: 'u_other' });
      expect(sessionMemory.list).toHaveBeenCalledWith(
        { space: 'marketing', userId: 'u_other' },
        { size: MAX_SESSION_MEMORY_LIST_SIZE }
      );
    });

    it('throws Forbidden without the read privilege, or for a caller without a profile', async () => {
      grantedPrivileges.clear();
      await expect(createClient().listMemories()).rejects.toThrow(
        new MemoryForbiddenError(READ_MEMORY_REQUIRED_MESSAGE)
      );

      grantedPrivileges.add(actionOf(apiPrivileges.readContextEngine));
      callerUserId = null;
      await expect(createClient().listMemories({ sessionId: 's-1' })).rejects.toThrow(
        new MemoryForbiddenError(NO_PROFILE_READ_MESSAGE)
      );
      expect(sessionMemory.list).not.toHaveBeenCalled();
    });

    it('throws while memory is turned off, and audits nothing', async () => {
      settings[CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID] = false;

      await expect(createClient().listMemories()).rejects.toThrow(MemoryDisabledError);
      expect(sessionMemory.list).not.toHaveBeenCalled();
      expect(auditLog).not.toHaveBeenCalled();
    });

    describe('telemetry', () => {
      const memory = (id: string) => ({ id }) as SessionMemory;

      it('reports how many memories a list returned, and never the session it was for', async () => {
        sessionMemory.list.mockResolvedValueOnce([memory('a'), memory('b')]);

        await createClient().listMemories({ sessionId: 's-1' });

        expect(analyticsService.reportListMemories.mock.calls).toEqual([
          [
            {
              outcome: 'success',
              totalMs: expect.any(Number),
              sessionScoped: true,
              memoriesReturned: 2,
              limitReached: false,
            },
          ],
        ]);
      });

      it('reports a list that returned as many memories as one list can', async () => {
        sessionMemory.list.mockResolvedValueOnce(
          Array.from({ length: MAX_SESSION_MEMORY_LIST_SIZE }, (_, i) => memory(`m-${i}`))
        );

        await createClient().listMemories();

        expect(analyticsService.reportListMemories.mock.calls).toEqual([
          [
            {
              outcome: 'success',
              totalMs: expect.any(Number),
              sessionScoped: false,
              memoriesReturned: MAX_SESSION_MEMORY_LIST_SIZE,
              limitReached: true,
            },
          ],
        ]);
      });

      it('reports a refused or failed list with the error type', async () => {
        await expect(createClient().listMemories({ userId: 'u_other' })).rejects.toThrow(
          apiPrivileges.manageMemory
        );
        sessionMemory.list.mockRejectedValueOnce(new Error('shard [3] of a hidden index failed'));
        await expect(createClient().listMemories({ sessionId: 's-1' })).rejects.toThrow(
          'shard [3]'
        );

        expect(analyticsService.reportListMemories.mock.calls).toEqual([
          [
            {
              outcome: 'failure',
              totalMs: expect.any(Number),
              sessionScoped: false,
              errorType: 'Forbidden',
            },
          ],
          [
            {
              outcome: 'failure',
              totalMs: expect.any(Number),
              sessionScoped: true,
              errorType: 'Error',
            },
          ],
        ]);
      });

      it('reports nothing while Context Engine or memory is turned off', async () => {
        settings[CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID] = false;
        await expect(createClient().listMemories()).rejects.toThrow(MemoryDisabledError);

        settings[CONTEXT_ENGINE_ENABLED_SETTING_ID] = false;
        await expect(createClient().listMemories()).rejects.toThrow(ContextEngineDisabledError);

        expect(analyticsService.reportListMemories).not.toHaveBeenCalled();
      });
    });
  });

  describe('hasMemories', () => {
    const hasMemories = () => createClient().hasMemories({ aiIndexId: 'ops' });

    beforeEach(() => {
      grantedPrivileges = new Set([actionOf(apiPrivileges.readContextEngine)]);
    });

    it("asks the store about the caller's memories in the request space", async () => {
      await expect(hasMemories()).resolves.toBe(true);
      expect(sessionMemory.hasAny).toHaveBeenCalledWith(
        { space: 'marketing', userId: 'jdoe' },
        'ops'
      );
    });

    it('returns false when the store has nothing', async () => {
      sessionMemory.hasAny.mockResolvedValueOnce(false);

      await expect(hasMemories()).resolves.toBe(false);
    });

    it('needs only the read privilege, and looks up no AI index and audits nothing', async () => {
      await expect(hasMemories()).resolves.toBe(true);
      expect(aiIndexService.get).not.toHaveBeenCalled();
      expect(auditLog).not.toHaveBeenCalled();
    });

    it('throws Forbidden without the read privilege', async () => {
      grantedPrivileges.clear();

      await expect(hasMemories()).rejects.toThrow(
        new MemoryForbiddenError(READ_MEMORY_REQUIRED_MESSAGE)
      );
      expect(sessionMemory.hasAny).not.toHaveBeenCalled();
    });

    it('throws while Context Engine is turned off in the space', async () => {
      settings[CONTEXT_ENGINE_ENABLED_SETTING_ID] = false;

      await expect(hasMemories()).rejects.toThrow(ContextEngineDisabledError);
      expect(sessionMemory.hasAny).not.toHaveBeenCalled();
    });

    it('throws while memory is turned off', async () => {
      settings[CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID] = false;

      await expect(hasMemories()).rejects.toThrow(MemoryDisabledError);
      expect(sessionMemory.hasAny).not.toHaveBeenCalled();
    });

    it('asks about the service account memories when the caller is one, without a user profile', async () => {
      principal = serviceAccount;
      callerUserId = null;

      await expect(hasMemories()).resolves.toBe(true);
      expect(sessionMemory.hasAny).toHaveBeenCalledWith(
        { space: 'marketing', userId: SERVICE_ACCOUNT_USER_ID },
        'ops'
      );
      expect(getCurrentProfileId).not.toHaveBeenCalled();
    });

    it('rejects a caller without a user profile', async () => {
      callerUserId = null;

      await expect(hasMemories()).rejects.toThrow(
        new MemoryForbiddenError(NO_PROFILE_READ_MESSAGE)
      );
      expect(sessionMemory.hasAny).not.toHaveBeenCalled();
    });
  });

  describe('getMemoryWritableAiIndexIds', () => {
    const dreaming = { enabled: true, facts: [{ type: 'preference' }] };
    const candidate = (
      id: string,
      overrides: Partial<MemoryWriteCandidate> = {}
    ): MemoryWriteCandidate => ({
      id,
      dreaming,
      dest: { type: 'data_stream', value: `ai-index-ds-${id}` },
      ...overrides,
    });
    const managedCandidate = { ...candidate('shared'), managed: true };
    const writableIds = (aiIndices: MemoryWriteCandidate[]) =>
      createClient().getMemoryWritableAiIndexIds(aiIndices);

    it('returns the AI indices that take memories and whose backing index the caller can write, managed or not', async () => {
      notWritableDests.add('ai-index-ds-sales');

      await expect(
        writableIds([
          candidate('ops'),
          candidate('sales'),
          managedCandidate,
          candidate('dormant', { dreaming: { ...dreaming, enabled: false } }),
          candidate('plain', { dreaming: undefined }),
        ])
      ).resolves.toEqual(new Set(['ops', 'shared']));
    });

    it('checks the Context Engine write privilege and each backing index of an AI index that takes memories, in one check', async () => {
      await writableIds([
        candidate('ops'),
        candidate('ops-copy', { dest: { type: 'data_stream', value: 'ai-index-ds-ops' } }),
        candidate('sales'),
        candidate('dormant', { dreaming: { ...dreaming, enabled: false } }),
      ]);

      expect(checkPrivileges).toHaveBeenCalledTimes(1);
      expect(checkPrivileges).toHaveBeenCalledWith({
        kibana: [actionOf(apiPrivileges.writeContextEngine)],
        elasticsearch: {
          cluster: [],
          index: { 'ai-index-ds-ops': ['write'], 'ai-index-ds-sales': ['write'] },
        },
      });
    });

    it('returns none to a caller without the Context Engine write privilege', async () => {
      grantedPrivileges = new Set();

      await expect(writableIds([candidate('ops')])).resolves.toEqual(new Set());
    });

    it('checks no privilege when no AI index takes memories', async () => {
      await expect(
        writableIds([candidate('dormant', { dreaming: { ...dreaming, enabled: false } })])
      ).resolves.toEqual(new Set());
      await expect(writableIds([])).resolves.toEqual(new Set());
      expect(checkPrivileges).not.toHaveBeenCalled();
    });

    it('reads no setting and audits nothing', async () => {
      settings = {};

      await expect(writableIds([candidate('ops')])).resolves.toEqual(new Set(['ops']));
      expect(auditLog).not.toHaveBeenCalled();
    });

    it('rethrows a failed privilege check', async () => {
      checkPrivileges.mockRejectedValueOnce(new Error('es unreachable'));

      await expect(writableIds([candidate('ops')])).rejects.toThrow('es unreachable');
    });

    it('agrees with saveEvents and remember on which AI indices the caller can write', async () => {
      notWritableDests.add('ai-index-ds-sales');
      const candidates = [candidate('ops'), candidate('sales'), managedCandidate];
      aiIndexService.get.mockImplementation(async (id: string) =>
        id === managedCandidate.id ? managedCandidate : candidate(id)
      );
      const client = createClient();

      const writable = await client.getMemoryWritableAiIndexIds(candidates);

      for (const { id } of candidates) {
        const save = client.saveEvents({ sessionId: 's1', aiIndexIds: [id], events: [userEvent] });
        const remember = client.remember({ sessionId: 's1', aiIndexIds: [id], content: 'note' });
        if (writable.has(id)) {
          await expect(save).resolves.toBeDefined();
          await expect(remember).resolves.toBeDefined();
        } else {
          await expect(save).rejects.toThrow(new AiIndexWriteForbiddenError(id));
          await expect(remember).rejects.toThrow(new AiIndexWriteForbiddenError(id));
        }
      }
      expect(writable).toEqual(new Set(['ops', 'shared']));
    });
  });
});
