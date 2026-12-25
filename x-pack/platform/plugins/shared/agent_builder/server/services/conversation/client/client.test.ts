/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient } from '@kbn/core/server';
import { loggerMock } from '@kbn/logging-mocks';
import { nodeBuilder } from '@kbn/es-query';
import { z } from '@kbn/zod/v4';
import {
  CONVERSATION_SCHEMA_VERSION,
  ConversationActivityEventType,
  ConversationParentRelation,
  ConversationRoundStatus,
  EventActorType,
  ExecutionStatus,
  TimelineEventType,
  TimelineTriggerType,
  createAgentNotFoundError,
  createAgentUnavailableError,
  isBackgroundExecutionAlreadyReportedError,
  isConversationBusyError,
  isConversationWriteConflictError,
  isNoActiveExecutionError,
  STEERS_PER_RUN_MAX,
  isConversationAwaitingPromptError,
  isConversationNotSteerableError,
  isTooManyPendingSteersError,
} from '@kbn/agent-builder-common';
import type { ConversationAccessControlEntry } from '@kbn/agent-builder-common/chat/access_control';
import {
  CONVERSATION_ACCESS_CONTROL_MAX_ENTRIES,
  CONVERSATION_ACCESS_CONTROL_PRINCIPAL_ID_MAX_LENGTH,
  ConversationAccessControlMode,
  ConversationAccessControlRole,
} from '@kbn/agent-builder-common/chat/access_control';
import type {
  ConversationEvent,
  ConversationSearchOptions,
  ConversationParentLink,
  ConversationTemplate,
  ConversationUpdatedTriggerEvent,
  SerializedMetadataValue,
  TimelineEvent,
} from '@kbn/agent-builder-common';
import type { AgentRegistry } from '../../agents/agent_registry';
import { CONVERSATION_BULK_GET_MAX_IDS } from '../../../../common/constants';
import { createRound } from '../../../test_utils';
import { completedRoundTimeline, pausedRoundTimeline } from '../../../test_utils/timeline';
import { buildPinnedFilter } from '../access_control/query';
import { createClient, type ConversationClient } from './client';
import { threadStartedEvent } from './threads';
import type { Document } from './converters';
import type { ActiveExecutionUpdate } from './types';
import type { AgentExecutionClient } from '../../execution/persistence';
import { roundToEvents } from './rounds_to_events';
import type { ConversationEventsServiceStart } from '../../conversation_events';
import { describeConversationWrite } from '../../../workflows/triggers/describe_conversation_write';

jest.mock('../templates/registry', () => ({ getTemplate: jest.fn() }));
// eslint-disable-next-line @kbn/compat/typescript-no-var-requires
const getTemplateMock: jest.Mock = require('../templates/registry').getTemplate;

jest.mock('../../../workflows/triggers/describe_conversation_write', () => {
  const actual = jest.requireActual('../../../workflows/triggers/describe_conversation_write');
  return { ...actual, describeConversationWrite: jest.fn(actual.describeConversationWrite) };
});
const describeConversationWriteMock = jest.mocked(describeConversationWrite);

const testSpace = 'default';

const createConflictError = () => Object.assign(new Error('version conflict'), { statusCode: 409 });

interface MockEsClient {
  search: jest.Mock;
  index: jest.Mock;
  delete: jest.Mock;
}

const mockEsClient: MockEsClient = {
  search: jest.fn(),
  index: jest.fn(),
  delete: jest.fn(),
};

interface MockRawEsClient {
  get: jest.Mock;
  index: jest.Mock;
  delete: jest.Mock;
  search: jest.Mock;
}

const mockExecutionClient = { peek: jest.fn() };

const mockRawEsClient: MockRawEsClient = {
  get: jest.fn(),
  index: jest.fn(),
  delete: jest.fn(),
  search: jest.fn(),
};

const TEST_CONVERSATION_INDEX = '.kibana_agent_builder_conversations';
const CONVERSATION_UPDATED_AT = '2025-08-04T06:44:19.123Z';
const expectUpdatedAtBumped = (document: { updated_at: string }) =>
  expect(new Date(document.updated_at).getTime()).toBeGreaterThan(
    new Date(CONVERSATION_UPDATED_AT).getTime()
  );

const mockConversationEvents: ConversationEventsServiceStart = {
  getDefinition: jest.fn(),
  list: jest.fn().mockReturnValue([]),
};

jest.mock('./storage', () => ({
  createStorage: jest.fn(() => ({
    getClient: jest.fn(() => mockEsClient),
  })),
  conversationIndexName: '.kibana_agent_builder_conversations',
}));

describe('ConversationClient', () => {
  let client: ConversationClient;
  let agentRegistry: jest.Mocked<Pick<AgentRegistry, 'get' | 'getIds'>>;

  const createConversationDocument = ({
    id = 'conversation-1',
    agentId = 'agent-1',
    userId = 'user-1',
    username = 'test-user',
    accessMode = ConversationAccessControlMode.Private,
    entries = [],
    seqNo = 1,
    primaryTerm = 1,
    // ES omits both fields entirely when `seq_no_primary_term` is not requested
    versioned = true,
    title = 'Conversation 1',
    rounds = [],
    attachments,
    workspaceId,
    parentConversation,
    read = false,
    readBy = [{ userId: 'unrelated-reader-id' }],
    hasReadBy = true,
    pinnedBy = [{ userId: 'unrelated-pinner-id' }],
    schemaVersion,
    events,
    space = testSpace,
    hasSpace = true,
    hasAccessControl = true,
    feedback,
  }: {
    id?: string;
    agentId?: string;
    userId?: string;
    username?: string;
    accessMode?: ConversationAccessControlMode;
    entries?: ConversationAccessControlEntry[];
    seqNo?: number;
    primaryTerm?: number;
    versioned?: boolean;
    title?: string;
    rounds?: unknown[];
    attachments?: unknown[];
    workspaceId?: string;
    parentConversation?: ConversationParentLink;
    read?: boolean;
    readBy?: Array<{ userId: string }>;
    hasReadBy?: boolean;
    pinnedBy?: Array<{ userId: string }>;
    schemaVersion?: number;
    events?: ConversationEvent[];
    space?: string;
    hasSpace?: boolean;
    hasAccessControl?: boolean;
    feedback?: Record<string, unknown>;
  } = {}): Document =>
    ({
      _id: id,
      ...(versioned ? { _seq_no: seqNo, _primary_term: primaryTerm } : {}),
      _source: {
        agent_id: agentId,
        user_id: userId,
        user_name: username,
        ...(hasSpace ? { space } : {}),
        title,
        created_at: '2024-09-04T06:44:17.944Z',
        updated_at: CONVERSATION_UPDATED_AT,
        read,
        ...(hasReadBy ? { read_by: readBy } : {}),
        pinned_by: pinnedBy,
        conversation_rounds: rounds,
        ...(attachments ? { attachments } : {}),
        ...(workspaceId ? { workspace_id: workspaceId } : {}),
        ...(parentConversation ? { parent_conversation: parentConversation } : {}),
        ...(schemaVersion !== undefined ? { schema_version: schemaVersion } : {}),
        ...(events !== undefined ? { events } : {}),
        ...(feedback ? { feedback } : {}),
        ...(hasAccessControl ? { access_control: { access_mode: accessMode, entries } } : {}),
      },
    }) as Document;

  const mockGetDocumentResponse = (doc: Document) => {
    mockRawEsClient.get.mockResolvedValue({
      _id: doc._id!,
      _index: TEST_CONVERSATION_INDEX,
      _source: doc._source,
      _seq_no: doc._seq_no,
      _primary_term: doc._primary_term,
      found: true,
    });
  };

  const mockGetDocumentResponseOnce = (doc: Document) => {
    mockRawEsClient.get.mockResolvedValueOnce({
      _id: doc._id!,
      _index: TEST_CONVERSATION_INDEX,
      _source: doc._source,
      _seq_no: doc._seq_no,
      _primary_term: doc._primary_term,
      found: true,
    });
  };

  /** Serves each document by its id, and not found for any other id. */
  const serveDocuments = (...documents: Document[]) => {
    const byId = new Map(documents.map((document) => [document._id, document]));

    mockRawEsClient.get.mockImplementation(async ({ id }: { id: string }) => {
      const document = byId.get(id);

      if (!document) {
        throw Object.assign(new Error('not found'), { meta: { statusCode: 404 } });
      }

      return {
        _id: id,
        _index: TEST_CONVERSATION_INDEX,
        _source: document._source,
        _seq_no: document._seq_no,
        _primary_term: document._primary_term,
        found: true,
      };
    });
  };

  const mockGetDocumentNotFound = () => {
    mockRawEsClient.get.mockRejectedValue(
      Object.assign(new Error('not found'), { meta: { statusCode: 404 } })
    );
  };

  const mockGetReturnsIndexedDocument = () => {
    mockRawEsClient.get.mockImplementation(async ({ id }: { id: string }) => {
      const { calls, results } = mockEsClient.index.mock;
      let callIndex = -1;
      for (let i = calls.length - 1; i >= 0; i--) {
        if (calls[i][0].id === id) {
          callIndex = i;
          break;
        }
      }
      if (callIndex === -1) {
        throw Object.assign(new Error('not found'), { meta: { statusCode: 404 } });
      }

      const { document } = calls[callIndex][0] as { document: Document['_source'] };
      const indexed = (await results[callIndex].value) as {
        _seq_no?: number;
        _primary_term?: number;
      };

      return {
        _id: id,
        _index: TEST_CONVERSATION_INDEX,
        _source: document,
        _seq_no: indexed._seq_no,
        _primary_term: indexed._primary_term,
        found: true,
      };
    });
  };

  const expectNoReadBy = (conversation: unknown) => {
    expect(conversation).not.toHaveProperty('read_by');
    expect(conversation).not.toHaveProperty('pinned_by');
  };

  const expectNoReadByInList = (conversations: unknown[]) => {
    conversations.forEach(expectNoReadBy);
  };

  const expectOwnerPermissions = (conversation: { permissions?: unknown }) => {
    expect(conversation.permissions).toEqual({
      rename: true,
      delete: true,
      update_access_control: true,
      feedback: true,
    });
  };

  const expectParticipantPermissions = (conversation: { permissions?: unknown }) => {
    expect(conversation.permissions).toEqual({
      rename: false,
      delete: false,
      update_access_control: false,
      feedback: false,
    });
  };

  const expectOwnerPermissionsInList = (conversations: Array<{ permissions?: unknown }>) => {
    conversations.forEach(expectOwnerPermissions);
  };

  const expectNoRoundsInList = (conversations: unknown[]) => {
    conversations.forEach((conversation) => {
      expect(conversation).not.toHaveProperty('rounds');
    });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    // `clearAllMocks` only clears call history — queued `mockResolvedValueOnce` /
    // `mockRejectedValueOnce` implementations survive it. Reset the ES client mocks fully so a
    // once-queued 409 left behind by a conflict test cannot leak into the next test (#289049).
    mockRawEsClient.get.mockReset();
    mockRawEsClient.index.mockReset();
    mockRawEsClient.delete.mockReset();
    mockRawEsClient.search.mockReset();
    mockEsClient.search.mockReset();
    mockEsClient.delete.mockReset();
    mockEsClient.index.mockReset();
    // Default OCC-style index response; describes that need something else override it.
    mockEsClient.index.mockResolvedValue({ _seq_no: 2, _primary_term: 1 });
    mockRawEsClient.index.mockResolvedValue({});
    mockRawEsClient.delete.mockResolvedValue({});
    mockExecutionClient.peek.mockReset();
    mockRawEsClient.search.mockResolvedValue({
      hits: { hits: [], total: { value: 0, relation: 'eq' } },
    });

    agentRegistry = {
      get: jest.fn().mockResolvedValue({ id: 'agent-1' }),
      getIds: jest.fn().mockResolvedValue(['agent-1']),
    };

    getTemplateMock.mockReset();

    client = createClient({
      space: testSpace,
      logger: loggerMock.create(),
      esClient: mockRawEsClient as unknown as ElasticsearchClient,
      executionClient: mockExecutionClient as unknown as AgentExecutionClient,
      agentRegistry: agentRegistry as unknown as AgentRegistry,
      conversationEvents: mockConversationEvents,
      user: {
        id: 'user-1',
        username: 'test-user',
        isAdmin: false,
      },
    });
  });

  describe('createThread', () => {
    const PARENT_ID = 'parent-1';
    const THREAD_ID = '6f1f9a52-3c1e-4a3e-9d8f-1a2b3c4d5e6f';
    const parentEvents = [...completedRoundTimeline('r1'), ...completedRoundTimeline('r2')];

    const parentDocument = (
      overrides: {
        parentConversation?: ConversationParentLink;
        readBy?: Array<{ userId: string }>;
        userId?: string;
        username?: string;
        entries?: ConversationAccessControlEntry[];
      } = {}
    ) =>
      createConversationDocument({
        id: PARENT_ID,
        title: 'Parent',
        schemaVersion: CONVERSATION_SCHEMA_VERSION,
        events: parentEvents,
        ...overrides,
      });

    let stored: Map<string, { source: Document['_source']; seqNo: number }>;

    const serveParentAndIndexed = (parent: Document, threadCount = 0) => {
      stored = new Map([[PARENT_ID, { source: parent._source, seqNo: 1 }]]);
      mockEsClient.search.mockResolvedValue({ hits: { hits: [], total: threadCount } });

      mockEsClient.index.mockImplementation(
        async ({
          id,
          document,
          op_type: opType,
        }: {
          id: string;
          document: Document['_source'];
          op_type?: string;
        }) => {
          if (opType === 'create' && stored.has(id)) {
            throw Object.assign(new Error('conflict'), { statusCode: 409 });
          }

          const seqNo = (stored.get(id)?.seqNo ?? 0) + 1;
          stored.set(id, { source: document, seqNo });

          return { _seq_no: seqNo, _primary_term: 1 };
        }
      );

      mockRawEsClient.get.mockImplementation(async ({ id }: { id: string }) => {
        const entry = stored.get(id);

        if (!entry) {
          throw Object.assign(new Error('not found'), { meta: { statusCode: 404 } });
        }

        return {
          _id: id,
          _index: TEST_CONVERSATION_INDEX,
          _source: entry.source,
          _seq_no: entry.seqNo,
          _primary_term: 1,
          found: true,
        };
      });
    };

    const indexedDocument = (id: string) => stored.get(id)?.source;

    it('writes the thread with the copied events, thread_started and the parent link', async () => {
      serveParentAndIndexed(parentDocument());

      const thread = await client.createThread(
        {
          parentConversationId: PARENT_ID,
          threadId: THREAD_ID,
          cutEventId: 'r1::execution_terminated',
        },
        { source: 'http_api' }
      );

      const document = indexedDocument(THREAD_ID);

      expect(document?.title).toBe('');
      const types = document?.events?.map(({ type }) => type);

      expect(document?.parent_conversation).toEqual({
        id: PARENT_ID,
        relation: ConversationParentRelation.thread,
      });
      expect(document?.access_control).toBeUndefined();
      expect(document?.events?.slice(0, completedRoundTimeline('r1').length)).toEqual(
        completedRoundTimeline('r1')
      );
      expect(types?.at(-1)).toBe(TimelineEventType.threadStarted);
      expect(document?.events?.at(-1)?.id).toBe(`thread_started::${THREAD_ID}`);
      expect(types).not.toContain(ConversationActivityEventType.conversationCreated);
      expect(document?.events?.at(-1)?.created_at).toBe(document?.created_at);
      expect(new Date(document?.created_at ?? 0).getTime()).toBeGreaterThan(
        new Date(completedRoundTimeline('r1')[0].created_at).getTime()
      );

      expect(thread.events?.[0].type).toBe(TimelineEventType.threadStarted);
      expect(thread.events?.[0].data).toEqual({
        cut_event_id: completedRoundTimeline('r1').at(-1)?.id,
      });
      expect(thread.rounds).toEqual([]);
      expect(thread.permissions).toEqual({
        rename: true,
        delete: false,
        update_access_control: false,
        feedback: true,
      });
    });

    it('starts a thread of a parent without events at thread_started', async () => {
      serveParentAndIndexed(
        createConversationDocument({
          id: PARENT_ID,
          title: 'Parent',
          schemaVersion: CONVERSATION_SCHEMA_VERSION,
          events: [],
        })
      );

      await client.createThread(
        { parentConversationId: PARENT_ID, threadId: THREAD_ID },
        { source: 'http_api' }
      );

      const threadEvents = indexedDocument(THREAD_ID)?.events;

      expect(threadEvents?.map(({ type }) => type)).toEqual([TimelineEventType.threadStarted]);
      expect(threadEvents?.[0].data).toEqual({});
    });

    it('records thread_created on the parent', async () => {
      serveParentAndIndexed(parentDocument());

      await client.createThread(
        {
          parentConversationId: PARENT_ID,
          threadId: THREAD_ID,
        },
        { source: 'http_api' }
      );

      const threadCreated = indexedDocument(PARENT_ID)?.events?.at(-1);

      expect(threadCreated).toMatchObject({
        id: `thread_created::${THREAD_ID}`,
        type: TimelineEventType.threadCreated,
      });
      expect(threadCreated?.data).toEqual({
        conversation_id: THREAD_ID,
        cut_event_id: 'r2::execution_terminated',
      });
      expect(mockEsClient.index).toHaveBeenCalledWith(
        expect.objectContaining({ id: PARENT_ID, refresh: false })
      );
    });

    it('records the given agent response as the cut', async () => {
      serveParentAndIndexed(parentDocument());

      await client.createThread(
        {
          parentConversationId: PARENT_ID,
          threadId: THREAD_ID,
          cutEventId: 'r1::execution_terminated',
        },
        { source: 'http_api' }
      );

      const threadCreated = indexedDocument(PARENT_ID)?.events?.at(-1);

      expect(threadCreated?.data).toEqual({
        conversation_id: THREAD_ID,
        cut_event_id: completedRoundTimeline('r1').at(-1)?.id,
      });
    });

    it('generates the thread id when none is given, and stores the title', async () => {
      serveParentAndIndexed(parentDocument());

      const thread = await client.createThread(
        { parentConversationId: PARENT_ID, title: 'Side question' },
        { source: 'http_api' }
      );

      expect(thread.id).toEqual(expect.any(String));
      expect(thread.id).not.toBe(THREAD_ID);
      expect(indexedDocument(thread.id)?.title).toBe('Side question');
      expect(indexedDocument(PARENT_ID)?.events?.at(-1)?.data).toMatchObject({
        conversation_id: thread.id,
      });
    });

    it('keeps the parent read for its creator and unread for everyone else', async () => {
      serveParentAndIndexed(
        parentDocument({ readBy: [{ userId: 'user-1' }, { userId: 'user-2' }] })
      );

      await client.createThread(
        { parentConversationId: PARENT_ID, threadId: THREAD_ID },
        { source: 'http_api' }
      );

      expect(indexedDocument(PARENT_ID)?.read_by).toEqual([{ userId: 'user-1' }]);
    });

    it('counts the threads of the parent in the space', async () => {
      serveParentAndIndexed(parentDocument());

      await client.createThread(
        { parentConversationId: PARENT_ID, threadId: THREAD_ID },
        { source: 'http_api' }
      );

      expect(mockEsClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          size: 0,
          track_total_hits: 100,
          query: {
            bool: {
              filter: [
                expect.anything(),
                { terms: { 'parent_conversation.id': [PARENT_ID] } },
                { term: { 'parent_conversation.relation': ConversationParentRelation.thread } },
              ],
            },
          },
        })
      );
    });

    it('refuses a thread past the most a parent lists', async () => {
      serveParentAndIndexed(parentDocument(), 100);

      await expect(
        client.createThread(
          { parentConversationId: PARENT_ID, threadId: THREAD_ID },
          { source: 'http_api' }
        )
      ).rejects.toThrow(/already has 100 threads/);
      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('refuses to start a thread from a thread', async () => {
      serveParentAndIndexed(
        parentDocument({
          parentConversation: { id: 'grand-parent', relation: ConversationParentRelation.thread },
        })
      );
      stored.set('grand-parent', {
        source: createConversationDocument({ id: 'grand-parent' })._source,
        seqNo: 1,
      });

      await expect(
        client.createThread(
          { parentConversationId: PARENT_ID, threadId: THREAD_ID },
          { source: 'http_api' }
        )
      ).rejects.toThrow(/is a thread/);
      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('answers not found for a missing parent', async () => {
      mockGetDocumentNotFound();

      await expect(
        client.createThread(
          { parentConversationId: PARENT_ID, threadId: THREAD_ID },
          { source: 'http_api' }
        )
      ).rejects.toThrow(/not found/i);
    });

    it('answers already exists on a resend and records the thread once', async () => {
      serveParentAndIndexed(parentDocument());

      await client.createThread(
        { parentConversationId: PARENT_ID, threadId: THREAD_ID },
        { source: 'http_api' }
      );

      await expect(
        client.createThread(
          { parentConversationId: PARENT_ID, threadId: THREAD_ID },
          { source: 'http_api' }
        )
      ).rejects.toThrow(/already exists/);

      const threadCreatedEvents = indexedDocument(PARENT_ID)?.events?.filter(
        ({ type }) => type === TimelineEventType.threadCreated
      );

      expect(threadCreatedEvents).toHaveLength(1);
    });

    describe('telemetry', () => {
      const reportThreadCreated = jest.fn();

      const createReportingClient = () =>
        createClient({
          space: testSpace,
          logger: loggerMock.create(),
          esClient: mockRawEsClient as unknown as ElasticsearchClient,
          executionClient: mockExecutionClient as unknown as AgentExecutionClient,
          agentRegistry: agentRegistry as unknown as AgentRegistry,
          conversationEvents: mockConversationEvents,
          user: { id: 'user-1', username: 'test-user', isAdmin: false },
          reportThreadCreated,
        });

      beforeEach(() => {
        reportThreadCreated.mockReset();
      });

      it('reports the thread with its entry point and the rounds it copied', async () => {
        serveParentAndIndexed(parentDocument());

        await createReportingClient().createThread(
          {
            parentConversationId: PARENT_ID,
            threadId: THREAD_ID,
            cutEventId: 'r1::execution_terminated',
            entryPoint: 'message',
          },
          { source: 'http_api' }
        );

        expect(reportThreadCreated).toHaveBeenCalledTimes(1);
        expect(reportThreadCreated).toHaveBeenCalledWith({
          threadId: THREAD_ID,
          parentConversationId: PARENT_ID,
          agentId: 'agent-1',
          entryPoint: 'message',
          cutRoundNumber: 1,
        });
      });

      it('reports api as the entry point when none is given', async () => {
        serveParentAndIndexed(parentDocument());

        await createReportingClient().createThread(
          { parentConversationId: PARENT_ID, threadId: THREAD_ID },
          { source: 'workflow' }
        );

        expect(reportThreadCreated).toHaveBeenCalledWith(
          expect.objectContaining({ entryPoint: 'api', cutRoundNumber: 2 })
        );
      });

      it('reports nothing when the thread cannot be recorded on the parent', async () => {
        serveParentAndIndexed(parentDocument());

        const indexStored = mockEsClient.index.getMockImplementation();

        mockEsClient.index.mockImplementation(async (params: { id: string }) => {
          if (params.id === PARENT_ID) {
            throw new Error('parent write failed');
          }

          return indexStored?.(params);
        });
        mockEsClient.search.mockResolvedValue({ hits: { hits: [] } });
        mockEsClient.delete.mockResolvedValue({ result: 'deleted' });

        await expect(
          createReportingClient().createThread(
            { parentConversationId: PARENT_ID, threadId: THREAD_ID },
            { source: 'http_api' }
          )
        ).rejects.toThrow('parent write failed');

        expect(reportThreadCreated).not.toHaveBeenCalled();
      });
    });

    it('deletes the thread when it cannot be recorded on the parent', async () => {
      serveParentAndIndexed(parentDocument());

      const indexStored = mockEsClient.index.getMockImplementation();
      const parentWriteError = new Error('parent write failed');

      mockEsClient.index.mockImplementation(async (params: { id: string }) => {
        if (params.id === PARENT_ID) {
          throw parentWriteError;
        }

        return indexStored?.(params);
      });
      mockEsClient.search.mockResolvedValue({ hits: { hits: [] } });
      mockEsClient.delete.mockResolvedValue({ result: 'deleted' });

      await expect(
        client.createThread(
          { parentConversationId: PARENT_ID, threadId: THREAD_ID },
          { source: 'http_api' }
        )
      ).rejects.toThrow(parentWriteError);

      expect(mockEsClient.delete).toHaveBeenCalledWith(expect.objectContaining({ id: THREAD_ID }));
    });
    it('deletes the thread a shared user started when it cannot be recorded on the parent', async () => {
      serveParentAndIndexed(
        parentDocument({
          userId: 'other-user-id',
          username: 'other-user',
          entries: [
            {
              type: 'user',
              id: 'user-1',
              added_at: '2026-01-01T00:00:00.000Z',
            } as ConversationAccessControlEntry,
          ],
        })
      );

      const indexStored = mockEsClient.index.getMockImplementation();
      const parentWriteError = new Error('parent write failed');

      mockEsClient.index.mockImplementation(async (params: { id: string }) => {
        if (params.id === PARENT_ID) {
          throw parentWriteError;
        }

        return indexStored?.(params);
      });
      mockEsClient.delete.mockResolvedValue({ result: 'deleted' });

      await expect(
        client.createThread(
          { parentConversationId: PARENT_ID, threadId: THREAD_ID },
          { source: 'http_api' }
        )
      ).rejects.toThrow(parentWriteError);

      expect(mockEsClient.delete).toHaveBeenCalledWith({ id: THREAD_ID });
    });
  });

  describe('listThreads', () => {
    const PARENT_ID = 'parent-1';

    it('searches the threads of the parent in the space, without an access clause', async () => {
      mockGetDocumentResponse(createConversationDocument({ id: PARENT_ID }));
      mockEsClient.search.mockResolvedValue({ hits: { hits: [] } });

      await client.listThreads(PARENT_ID);

      const [{ query, size }] = mockEsClient.search.mock.calls[0];

      expect(query).toEqual({
        bool: {
          filter: [
            expect.anything(),
            { terms: { 'parent_conversation.id': [PARENT_ID] } },
            { term: { 'parent_conversation.relation': ConversationParentRelation.thread } },
          ],
        },
      });
      expect(JSON.stringify(query)).not.toContain('access_control');
      expect(size).toBe(100);
    });

    it('refuses to list the threads of a thread without searching', async () => {
      mockGetDocumentResponse(
        createConversationDocument({
          id: PARENT_ID,
          parentConversation: { id: 'grand-parent', relation: ConversationParentRelation.thread },
        })
      );

      await expect(client.listThreads(PARENT_ID)).rejects.toThrow(/is a thread/);
      expect(mockEsClient.search).not.toHaveBeenCalled();
    });

    it('answers not found without searching when the parent is not accessible', async () => {
      mockGetDocumentNotFound();

      await expect(client.listThreads(PARENT_ID)).rejects.toThrow(/not found/i);
      expect(mockEsClient.search).not.toHaveBeenCalled();
    });

    it('maps each thread to its summary', async () => {
      mockGetDocumentResponse(createConversationDocument({ id: PARENT_ID }));

      const thread = createConversationDocument({
        id: 'thread-1',
        title: 'Side question',
        events: [
          ...completedRoundTimeline('r1'),
          threadStartedEvent('thread-1', {
            created_at: '2026-01-01T00:02:00.000Z',
            actor: { type: EventActorType.user, id: 'user-1' },
          }),
          ...completedRoundTimeline('r2'),
        ],
      });

      mockEsClient.search.mockResolvedValue({ hits: { hits: [thread] } });

      const { results } = await client.listThreads(PARENT_ID);

      expect(results).toEqual([
        expect.objectContaining({
          id: 'thread-1',
          title: 'Side question',
          permissions: {
            rename: true,
            delete: false,
            update_access_control: false,
            feedback: true,
          },
          user_message: expect.objectContaining({ id: 'r2::user_message' }),
          message_count: 2,
          participant_count: 1,
        }),
      ]);
    });
  });

  describe('thread access through the parent', () => {
    const PARENT_ID = 'parent-1';
    const THREAD_ID = 'thread-1';
    const OTHER_USER = { userId: 'other-user-id', username: 'other-user' };

    const sharedWith = (userId: string): ConversationAccessControlEntry[] => [
      {
        type: 'user',
        id: userId,
        added_at: '2026-01-01T00:00:00.000Z',
      } as ConversationAccessControlEntry,
    ];

    /** A thread stores no access control: only its creator and the link to its parent. */
    const threadDocument = ({
      userId = 'user-1',
      username = 'test-user',
      feedback,
    }: { userId?: string; username?: string; feedback?: Record<string, unknown> } = {}) =>
      createConversationDocument({
        id: THREAD_ID,
        userId,
        username,
        hasAccessControl: false,
        parentConversation: { id: PARENT_ID, relation: ConversationParentRelation.thread },
        feedback,
      });

    const parentDocument = ({
      userId = OTHER_USER.userId,
      username = OTHER_USER.username,
      accessMode = ConversationAccessControlMode.Private,
      entries = [],
    }: {
      userId?: string;
      username?: string;
      accessMode?: ConversationAccessControlMode;
      entries?: ConversationAccessControlEntry[];
    } = {}) => createConversationDocument({ id: PARENT_ID, userId, username, accessMode, entries });

    const createAdminClient = () =>
      createClient({
        space: testSpace,
        logger: loggerMock.create(),
        esClient: mockRawEsClient as unknown as ElasticsearchClient,
        executionClient: mockExecutionClient as unknown as AgentExecutionClient,
        agentRegistry: agentRegistry as unknown as AgentRegistry,
        conversationEvents: mockConversationEvents,
        user: { id: 'admin-id', username: 'admin', isAdmin: true },
      });

    const rename = (conversationClient: ConversationClient) =>
      conversationClient.update(
        { id: THREAD_ID, title: 'Renamed' },
        { access: 'rename', source: 'http_api' }
      );

    describe('converse', () => {
      it('lets the owner of the parent read a thread someone else started', async () => {
        serveDocuments(
          threadDocument(OTHER_USER),
          parentDocument({ userId: 'user-1', username: 'test-user' })
        );

        await expect(client.get(THREAD_ID)).resolves.toMatchObject({ id: THREAD_ID });
      });

      it("lets a user in the parent's entries read a thread someone else started", async () => {
        serveDocuments(
          threadDocument({ userId: 'third-user-id', username: 'third-user' }),
          parentDocument({ entries: sharedWith('user-1') })
        );

        await expect(client.get(THREAD_ID)).resolves.toMatchObject({ id: THREAD_ID });
      });

      it('lets anyone read a thread of a public parent', async () => {
        serveDocuments(
          threadDocument({ userId: 'third-user-id', username: 'third-user' }),
          parentDocument({ accessMode: ConversationAccessControlMode.Public })
        );

        await expect(client.get(THREAD_ID)).resolves.toMatchObject({ id: THREAD_ID });
      });

      it('answers not found to a stranger to the parent', async () => {
        serveDocuments(threadDocument(OTHER_USER), parentDocument());

        await expect(client.get(THREAD_ID)).rejects.toThrow(/not found/i);
      });

      it('answers not found to the creator of a thread who is no longer in the parent', async () => {
        serveDocuments(threadDocument(), parentDocument());

        await expect(client.get(THREAD_ID)).rejects.toThrow(/not found/i);
      });

      it('answers not found when the parent is gone', async () => {
        serveDocuments(threadDocument());

        await expect(client.get(THREAD_ID)).rejects.toThrow(/not found/i);
      });

      it("checks agent use access on the thread's own agent", async () => {
        serveDocuments(
          threadDocument(OTHER_USER),
          parentDocument({ userId: 'user-1', username: 'test-user' })
        );
        agentRegistry.get.mockRejectedValue(createAgentNotFoundError({ agentId: 'agent-1' }));

        await expect(client.get(THREAD_ID)).rejects.toThrow(/not found/i);
        expect(agentRegistry.get).toHaveBeenCalledWith('agent-1', { access: 'use' });
      });

      it('reads a conversation that is not a thread once', async () => {
        serveDocuments(createConversationDocument());

        await client.get('conversation-1');

        expect(mockRawEsClient.get).toHaveBeenCalledTimes(1);
      });
    });

    describe('rename', () => {
      it('lets the owner of the parent rename a thread someone else started', async () => {
        serveDocuments(
          threadDocument(OTHER_USER),
          parentDocument({ userId: 'user-1', username: 'test-user' })
        );

        await rename(client);

        expect(mockEsClient.index).toHaveBeenCalledWith(
          expect.objectContaining({
            id: THREAD_ID,
            document: expect.objectContaining({ title: 'Renamed' }),
          })
        );
        expect(mockEsClient.index.mock.calls[0][0].document).not.toHaveProperty('access_control');
      });

      it("refuses a user in the parent's entries, even the thread's creator", async () => {
        serveDocuments(threadDocument(), parentDocument({ entries: sharedWith('user-1') }));

        await expect(rename(client)).rejects.toThrow(/not found/i);
        expect(mockEsClient.index).not.toHaveBeenCalled();
      });

      it('lets an admin rename a thread of a public parent', async () => {
        serveDocuments(
          threadDocument(),
          parentDocument({ accessMode: ConversationAccessControlMode.Public })
        );

        await rename(createAdminClient());

        expect(mockEsClient.index).toHaveBeenCalledWith(expect.objectContaining({ id: THREAD_ID }));
      });

      it('refuses a stranger to the parent', async () => {
        serveDocuments(threadDocument(OTHER_USER), parentDocument());

        await expect(rename(client)).rejects.toThrow(/not found/i);
      });

      it('answers not found when the parent is gone', async () => {
        serveDocuments(threadDocument());

        await expect(rename(client)).rejects.toThrow(/not found/i);
      });
    });

    describe('feedback', () => {
      const EXECUTION_ID = 'round-1::execution';
      const feedback = {
        [EXECUTION_ID]: { vote: 'up', submitted_at: '2026-01-01T00:00:00.000Z' },
      };

      /** Retracting a vote needs no terminal event, so it shows whether the write was allowed. */
      const retractVote = (conversationClient: ConversationClient) =>
        conversationClient.updateRoundFeedback(THREAD_ID, EXECUTION_ID, { vote: null });

      it("lets the thread's creator vote on its answers", async () => {
        serveDocuments(
          threadDocument({ feedback }),
          parentDocument({ entries: sharedWith('user-1') })
        );

        await retractVote(client);

        expect(mockEsClient.index).toHaveBeenCalledWith(expect.objectContaining({ id: THREAD_ID }));
      });

      it('refuses the owner of the parent on a thread someone else started', async () => {
        serveDocuments(
          threadDocument({ ...OTHER_USER, feedback }),
          parentDocument({ userId: 'user-1', username: 'test-user' })
        );

        await expect(retractVote(client)).rejects.toThrow(/not found/i);
        expect(mockEsClient.index).not.toHaveBeenCalled();
      });

      it("refuses the thread's creator once they lose access to the parent", async () => {
        serveDocuments(threadDocument({ feedback }), parentDocument());

        await expect(retractVote(client)).rejects.toThrow(/not found/i);
        expect(mockEsClient.index).not.toHaveBeenCalled();
      });
    });

    describe('delete', () => {
      const serveChildren = (childIdsByParent: Record<string, string[]>) => {
        mockEsClient.search.mockImplementation(
          async ({ query }: { query: { bool: { filter: QueryDslQueryContainer[] } } }) => {
            const parentConversationId = query.bool.filter
              .map((clause) => clause?.term?.['parent_conversation.id'])
              .find(Boolean) as string;

            return {
              hits: {
                hits: (childIdsByParent[parentConversationId] ?? []).map((_id) => ({
                  _id,
                  _source: {
                    parent_conversation: {
                      id: parentConversationId,
                      relation: ConversationParentRelation.thread,
                    },
                  },
                })),
              },
            };
          }
        );
        mockEsClient.delete.mockResolvedValue({ result: 'deleted' });
      };

      it('deletes a thread a shared user started when the owner deletes the parent', async () => {
        serveDocuments(
          threadDocument({ userId: 'third-user-id', username: 'third-user' }),
          parentDocument({
            userId: 'user-1',
            username: 'test-user',
            entries: sharedWith('third-user-id'),
          })
        );
        serveChildren({ [PARENT_ID]: [THREAD_ID] });

        await client.delete(PARENT_ID);

        expect(mockEsClient.delete).toHaveBeenCalledWith({ id: THREAD_ID });
        expect(mockEsClient.delete).toHaveBeenCalledWith({ id: PARENT_ID });
      });

      it('deletes the threads of a public parent an admin deletes', async () => {
        serveDocuments(
          threadDocument(),
          parentDocument({ accessMode: ConversationAccessControlMode.Public })
        );
        serveChildren({ [PARENT_ID]: [THREAD_ID] });

        await createAdminClient().delete(PARENT_ID);

        expect(mockEsClient.delete).toHaveBeenCalledWith({ id: THREAD_ID });
        expect(mockEsClient.delete).toHaveBeenCalledWith({ id: PARENT_ID });
      });

      it('deletes the threads of a parent without reading them', async () => {
        serveDocuments(
          threadDocument(),
          parentDocument({ userId: 'user-1', username: 'test-user' })
        );
        serveChildren({ [PARENT_ID]: [THREAD_ID] });

        await client.delete(PARENT_ID);

        expect(mockRawEsClient.get).toHaveBeenCalledTimes(1);
        expect(mockEsClient.search).toHaveBeenCalledTimes(1);
        expect(mockEsClient.delete).toHaveBeenCalledWith({ id: THREAD_ID });
      });
    });

    describe('operations a thread does not support', () => {
      const operations: Array<
        [string, (conversationClient: ConversationClient) => Promise<unknown>]
      > = [
        [
          'updateAccessControl',
          (conversationClient) =>
            conversationClient.updateAccessControl(
              THREAD_ID,
              { access_mode: ConversationAccessControlMode.Public, entries: [] },
              { source: 'http_api' }
            ),
        ],
        [
          'addAccessControlEntries',
          (conversationClient) =>
            conversationClient.addAccessControlEntries(
              THREAD_ID,
              [{ type: 'user', id: 'third-user-id', role: ConversationAccessControlRole.Member }],
              { source: 'http_api' }
            ),
        ],
        [
          'removeAccessControlEntries',
          (conversationClient) =>
            conversationClient.removeAccessControlEntries(
              THREAD_ID,
              [{ type: 'user', id: 'third-user-id' }],
              { source: 'http_api' }
            ),
        ],
        [
          'applyTemplate',
          (conversationClient) =>
            conversationClient.applyTemplate(THREAD_ID, 'tmpl-a', { source: 'http_api' }),
        ],
        [
          'patchMetadata',
          (conversationClient) =>
            conversationClient.patchMetadata(
              THREAD_ID,
              { severity: 'high' },
              { source: 'http_api' }
            ),
        ],
        ['delete', (conversationClient) => conversationClient.delete(THREAD_ID)],
        [
          'createThread',
          (conversationClient) =>
            conversationClient.createThread(
              { parentConversationId: THREAD_ID },
              { source: 'http_api' }
            ),
        ],
        ['listThreads', (conversationClient) => conversationClient.listThreads(THREAD_ID)],
      ];

      beforeEach(() => {
        getTemplateMock.mockReturnValue({ id: 'tmpl-a', version: 1, fields: {} });
      });

      it.each(operations)(
        '%s answers bad request to the owner of the parent, without a write',
        async (_name, operation) => {
          serveDocuments(
            threadDocument(),
            parentDocument({ userId: 'user-1', username: 'test-user' })
          );

          await expect(operation(client)).rejects.toThrow(/is a thread/);
          expect(mockEsClient.index).not.toHaveBeenCalled();
          expect(mockEsClient.delete).not.toHaveBeenCalled();
        }
      );

      it.each(operations)(
        '%s answers not found to a stranger to the parent, like any operation they cannot see',
        async (_name, operation) => {
          serveDocuments(threadDocument(OTHER_USER), parentDocument());

          await expect(operation(client)).rejects.toThrow(/not found/i);
          expect(mockEsClient.index).not.toHaveBeenCalled();
          expect(mockEsClient.delete).not.toHaveBeenCalled();
        }
      );
    });

    describe('access control', () => {
      it("returns the parent's access control on a thread", async () => {
        const entries = sharedWith('user-1');

        serveDocuments(threadDocument(), parentDocument({ entries }));

        await expect(client.get(THREAD_ID)).resolves.toMatchObject({
          access_control: { access_mode: ConversationAccessControlMode.Private, entries },
        });
      });

      it("names the parent's owner on a thread's parent link", async () => {
        serveDocuments(threadDocument(), parentDocument({ entries: sharedWith('user-1') }));

        await expect(client.get(THREAD_ID)).resolves.toMatchObject({
          user: { id: 'user-1' },
          parent_conversation: {
            id: PARENT_ID,
            relation: ConversationParentRelation.thread,
            user: { id: OTHER_USER.userId, username: OTHER_USER.username },
          },
        });
      });

      it("gives the server's own reads of a thread the parent's access control", async () => {
        const entries = sharedWith('user-1');

        serveDocuments(threadDocument(), parentDocument({ entries }));

        const { conversation } = await client.getWithVersion(THREAD_ID);

        expect(conversation.access_control).toEqual({
          access_mode: ConversationAccessControlMode.Private,
          entries,
        });
      });
    });

    describe('permissions', () => {
      it('gives the owner of the parent rename only, on a thread someone else started', async () => {
        serveDocuments(
          threadDocument(OTHER_USER),
          parentDocument({ userId: 'user-1', username: 'test-user' })
        );

        const thread = await client.get(THREAD_ID);

        expect(thread.permissions).toEqual({
          rename: true,
          delete: false,
          update_access_control: false,
          feedback: false,
        });
      });

      it("gives the thread's creator in the parent's entries feedback only", async () => {
        serveDocuments(threadDocument(), parentDocument({ entries: sharedWith('user-1') }));

        const thread = await client.get(THREAD_ID);

        expect(thread.permissions).toEqual({
          rename: false,
          delete: false,
          update_access_control: false,
          feedback: true,
        });
      });

      it("shows the feedback to the thread's creator only", async () => {
        const feedback = {
          'round-1::execution': { vote: 'up', submitted_at: '2026-01-01T00:00:00.000Z' },
        };

        serveDocuments(
          threadDocument({ feedback }),
          parentDocument({ entries: sharedWith('user-1') })
        );
        await expect(client.get(THREAD_ID)).resolves.toHaveProperty('feedback', feedback);

        serveDocuments(
          threadDocument({ ...OTHER_USER, feedback }),
          parentDocument({ userId: 'user-1', username: 'test-user' })
        );
        await expect(client.get(THREAD_ID)).resolves.not.toHaveProperty('feedback');
      });
    });

    describe('parent history', () => {
      const threadStarted = threadStartedEvent(THREAD_ID, {
        created_at: '2026-01-01T00:02:00.000Z',
        actor: { type: EventActorType.user, id: 'user-1' },
      });

      const serveThreadWithParentHistory = () =>
        serveDocuments(
          createConversationDocument({
            id: THREAD_ID,
            hasAccessControl: false,
            parentConversation: { id: PARENT_ID, relation: ConversationParentRelation.thread },
            schemaVersion: CONVERSATION_SCHEMA_VERSION,
            events: [
              ...completedRoundTimeline('r1'),
              threadStarted,
              ...completedRoundTimeline('r2'),
            ],
          }),
          parentDocument({ userId: 'user-1', username: 'test-user' })
        );

      it('returns the history copied from the parent by default', async () => {
        serveThreadWithParentHistory();

        const { events } = await client.get(THREAD_ID);

        expect(events?.[0]).toEqual(completedRoundTimeline('r1')[0]);
      });

      it('leaves out the history copied from the parent when asked', async () => {
        serveThreadWithParentHistory();

        const { events } = await client.get(THREAD_ID, { excludeThreadParentHistory: true });

        expect(events).toEqual([threadStarted, ...completedRoundTimeline('r2')]);
      });
    });
  });

  describe('list with threads', () => {
    const PARENT_CONVERSATION_ID = 'parent-1';

    const threadDocument = (id: string) =>
      createConversationDocument({
        id,
        userId: 'other-user-id',
        username: 'other-user',
        parentConversation: {
          id: PARENT_CONVERSATION_ID,
          relation: ConversationParentRelation.thread,
        },
      });

    const mockParentConversationsThenThreads = (
      parentConversations: Document[],
      buckets: Array<{ key: string; doc_count: number; threads: Document[] }>
    ) => {
      mockEsClient.search
        .mockResolvedValueOnce({ hits: { hits: parentConversations } })
        .mockResolvedValueOnce({
          hits: { hits: [] },
          aggregations: {
            by_parent_conversation: {
              buckets: buckets.map(({ threads, ...bucket }) => ({
                ...bucket,
                threads: { hits: { total: { value: bucket.doc_count }, hits: threads } },
              })),
            },
          },
        });
    };

    it('returns the threads other users created on a parent conversation the caller can read', async () => {
      mockParentConversationsThenThreads(
        [createConversationDocument({ id: PARENT_CONVERSATION_ID })],
        [
          {
            key: PARENT_CONVERSATION_ID,
            doc_count: 2,
            threads: [threadDocument('thread-2'), threadDocument('thread-1')],
          },
        ]
      );

      const { results } = await client.list({ includeThreads: true });

      expect(results).toHaveLength(1);
      expect(results[0].threads?.results.map(({ id }) => id)).toEqual(['thread-2', 'thread-1']);
      expect(Object.keys(results[0].threads?.results[0] ?? {}).sort()).toEqual([
        'created_at',
        'id',
        'permissions',
        'read',
        'title',
        'updated_at',
        'user',
      ]);
      expect(results[0].threads?.results[0].permissions).toEqual({
        rename: true,
        delete: false,
        update_access_control: false,
        feedback: false,
      });
      expect(results[0].threads?.total).toBe(2);
    });

    it('fetches threads by the parent conversation ids of the page only, without an access clause', async () => {
      mockParentConversationsThenThreads(
        [
          createConversationDocument({ id: PARENT_CONVERSATION_ID }),
          createConversationDocument({ id: 'p2' }),
        ],
        []
      );

      await client.list({ includeThreads: true });

      const [{ query, size, aggs }] = mockEsClient.search.mock.calls[1];

      expect(query).toEqual({
        bool: {
          filter: [
            expect.anything(),
            { terms: { 'parent_conversation.id': [PARENT_CONVERSATION_ID, 'p2'] } },
            { term: { 'parent_conversation.relation': ConversationParentRelation.thread } },
          ],
        },
      });
      expect(JSON.stringify(query)).not.toContain('access_control');
      expect(size).toBe(0);
      expect(aggs.by_parent_conversation.terms).toEqual({
        field: 'parent_conversation.id',
        size: 2,
      });
      expect(aggs.by_parent_conversation.aggs.threads.top_hits).toEqual(
        expect.objectContaining({ size: 5, sort: [{ created_at: { order: 'desc' } }] })
      );
    });

    it('takes the total from the bucket when a parent conversation has more threads than it lists', async () => {
      mockParentConversationsThenThreads(
        [createConversationDocument({ id: PARENT_CONVERSATION_ID })],
        [{ key: PARENT_CONVERSATION_ID, doc_count: 12, threads: [threadDocument('thread-1')] }]
      );

      const { results } = await client.list({ includeThreads: true });

      expect(results[0].threads?.results).toHaveLength(1);
      expect(results[0].threads?.total).toBe(12);
    });

    it('gives a parent conversation without threads an empty list', async () => {
      mockParentConversationsThenThreads(
        [createConversationDocument({ id: PARENT_CONVERSATION_ID })],
        []
      );

      const { results } = await client.list({ includeThreads: true });

      expect(results[0].threads).toEqual({ results: [], total: 0 });
    });

    it('never queries threads when no parent conversation is listed', async () => {
      mockEsClient.search.mockResolvedValueOnce({ hits: { hits: [] } });

      const { results } = await client.list({ includeThreads: true });

      expect(results).toEqual([]);
      expect(mockEsClient.search).toHaveBeenCalledTimes(1);
    });

    it('leaves rows as they are without includeThreads', async () => {
      mockEsClient.search.mockResolvedValueOnce({
        hits: { hits: [createConversationDocument({ id: PARENT_CONVERSATION_ID })] },
      });

      const { results } = await client.list();

      expect(mockEsClient.search).toHaveBeenCalledTimes(1);
      expect(results[0]).not.toHaveProperty('threads');
    });
  });

  describe('list', () => {
    it('requests access_control and origin, and preserves them in listed conversations', async () => {
      const origin = {
        external_conversation_id: 'team:T123/channel:C123/thread:1712345678.000100',
      };
      mockEsClient.search.mockResolvedValue({
        hits: {
          hits: [
            {
              ...createConversationDocument({
                accessMode: ConversationAccessControlMode.Public,
              }),
              _source: {
                ...createConversationDocument({
                  accessMode: ConversationAccessControlMode.Public,
                })._source!,
                origin,
              },
            },
          ],
        },
      });

      const { results: result } = await client.list();

      expectNoReadByInList(result);
      expectOwnerPermissionsInList(result);
      expectNoRoundsInList(result);
      expect(mockEsClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          seq_no_primary_term: true,
          _source: expect.arrayContaining(['access_control', 'origin']),
        })
      );
      expect(result[0]).toEqual(
        expect.objectContaining({
          access_control: {
            access_mode: ConversationAccessControlMode.Public,
            entries: [],
          },
          origin,
        })
      );
    });

    it('filters listed conversations to public, owned or shared conversations for accessible agents', async () => {
      agentRegistry.getIds.mockResolvedValue(['agent-1', 'agent-2']);
      mockEsClient.search.mockResolvedValue({
        hits: {
          hits: [createConversationDocument()],
        },
      });

      const { results: result } = await client.list();

      expectNoReadByInList(result);
      expectOwnerPermissionsInList(result);
      expectNoRoundsInList(result);
      expect(agentRegistry.getIds).toHaveBeenCalled();
      expect(mockEsClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          query: {
            bool: {
              filter: [
                expect.any(Object),
                {
                  bool: {
                    filter: [
                      {
                        bool: {
                          should: [
                            {
                              term: {
                                'access_control.access_mode': ConversationAccessControlMode.Public,
                              },
                            },
                            {
                              bool: {
                                should: [
                                  { term: { user_id: 'user-1' } },
                                  {
                                    bool: {
                                      must_not: { exists: { field: 'user_id' } },
                                      filter: { term: { user_name: 'test-user' } },
                                    },
                                  },
                                ],
                                minimum_should_match: 1,
                              },
                            },
                            {
                              nested: {
                                path: 'access_control.entries',
                                ignore_unmapped: true,
                                query: {
                                  bool: {
                                    filter: [
                                      { term: { 'access_control.entries.type': 'user' } },
                                      { term: { 'access_control.entries.id': 'user-1' } },
                                    ],
                                  },
                                },
                              },
                            },
                          ],
                          minimum_should_match: 1,
                        },
                      },
                      { terms: { agent_id: ['agent-1', 'agent-2'] } },
                    ],
                  },
                },
                // Hide sub-agent conversations from the nav list
                { bool: { must_not: [{ exists: { field: 'parent_conversation' } }] } },
              ],
            },
          },
        })
      );
    });

    it('uses the requested agent id as the only agent filter when it is accessible', async () => {
      agentRegistry.getIds.mockResolvedValue(['agent-1', 'agent-2']);
      mockEsClient.search.mockResolvedValue({
        hits: {
          hits: [createConversationDocument()],
        },
      });

      const { results: result } = await client.list({ agentId: 'agent-2' });

      expectNoReadByInList(result);
      expectOwnerPermissionsInList(result);
      expectNoRoundsInList(result);
      expect(mockEsClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          query: expect.objectContaining({
            bool: expect.objectContaining({
              filter: expect.arrayContaining([
                expect.objectContaining({
                  bool: expect.objectContaining({
                    filter: expect.arrayContaining([{ terms: { agent_id: ['agent-2'] } }]),
                  }),
                }),
              ]),
            }),
          }),
        })
      );
      expect(mockEsClient.search).not.toHaveBeenCalledWith(
        expect.objectContaining({
          query: expect.objectContaining({
            bool: expect.objectContaining({
              filter: expect.arrayContaining([{ term: { agent_id: 'agent-2' } }]),
            }),
          }),
        })
      );
    });

    it('returns an empty list without querying conversations when the requested agent is inaccessible', async () => {
      agentRegistry.getIds.mockResolvedValue(['agent-1']);

      await expect(client.list({ agentId: 'agent-2' })).resolves.toEqual({ results: [], total: 0 });

      expect(mockEsClient.search).not.toHaveBeenCalled();
    });

    it('returns an empty list when the user cannot access any underlying agents', async () => {
      agentRegistry.getIds.mockResolvedValue([]);

      await expect(client.list()).resolves.toEqual({ results: [], total: 0 });

      expect(mockEsClient.search).not.toHaveBeenCalled();
    });

    // --- pagination ---

    it('sends from=0, size=1000, descending sort, and track_total_hits=10000 by default', async () => {
      mockEsClient.search.mockResolvedValue({
        hits: { hits: [], total: { value: 0, relation: 'eq' } },
      });

      await client.list();

      expect(mockEsClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          from: 0,
          size: 1000,
          sort: [{ updated_at: { order: 'desc' } }, { created_at: { order: 'desc' } }],
          track_total_hits: 10_000,
        })
      );
    });

    it('computes from = (page - 1) * perPage', async () => {
      mockEsClient.search.mockResolvedValue({
        hits: { hits: [], total: { value: 0, relation: 'eq' } },
      });

      await client.list({ page: 3, perPage: 10 });

      expect(mockEsClient.search).toHaveBeenCalledWith(
        expect.objectContaining({ from: 20, size: 10 })
      );
    });

    it('passes sortOrder: asc to both sort fields', async () => {
      mockEsClient.search.mockResolvedValue({
        hits: { hits: [], total: { value: 0, relation: 'eq' } },
      });

      await client.list({ sortOrder: 'asc' });

      expect(mockEsClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          sort: [{ updated_at: { order: 'asc' } }, { created_at: { order: 'asc' } }],
        })
      );
    });

    // --- total count ---

    it('returns total when hits.total is a plain number', async () => {
      mockEsClient.search.mockResolvedValue({ hits: { hits: [], total: 7 } });

      const result = await client.list();

      expect(result.total).toBe(7);
    });

    it('returns total from hits.total.value when ES returns the object form', async () => {
      mockEsClient.search.mockResolvedValue({
        hits: { hits: [], total: { value: 42, relation: 'eq' } },
      });

      const result = await client.list();

      expect(result.total).toBe(42);
    });

    it('caps total at 10000 when ES reports more via track_total_hits', async () => {
      mockEsClient.search.mockResolvedValue({
        hits: { hits: [], total: { value: 99_999, relation: 'gte' } },
      });

      const result = await client.list();

      expect(result.total).toBe(10_000);
    });

    // --- pinned filter ---

    const listFilter = async (options?: { pinned?: boolean }) => {
      mockEsClient.search.mockResolvedValue({ hits: { hits: [] } });

      await client.list(options);

      return mockEsClient.search.mock.calls[0][0].query.bool.filter as unknown[];
    };

    // Shape is covered in access_control/query.test.ts; here we only assert list() applies it.
    const pinnedByCurrentUser = buildPinnedFilter({
      user: { id: 'user-1', username: 'test-user' },
      pinned: true,
    })[0];

    it('omits the pinned filter when pinned is undefined', async () => {
      const filterArray = await listFilter();

      expect(filterArray).not.toContainEqual(pinnedByCurrentUser);
      expect(filterArray).not.toContainEqual({ bool: { must_not: pinnedByCurrentUser } });
    });

    it('matches only conversations the calling user pinned when pinned is true', async () => {
      expect(await listFilter({ pinned: true })).toContainEqual(pinnedByCurrentUser);
    });

    it('negates the per-user match for pinned: false to include pre-field documents', async () => {
      const filterArray = await listFilter({ pinned: false });

      expect(filterArray).toContainEqual({ bool: { must_not: pinnedByCurrentUser } });
      // A plain term: { pinned: false } would silently exclude documents created
      // before the pinned field was added; must never be used.
      expect(filterArray).not.toContainEqual({ term: { pinned: false } });
    });
  });

  describe('search', () => {
    it('sends a match_bool_prefix on title as a must clause', async () => {
      mockEsClient.search.mockResolvedValue({ hits: { hits: [] } });

      await client.search({ query: 'sales rep' });

      expect(mockEsClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          query: expect.objectContaining({
            bool: expect.objectContaining({
              must: expect.arrayContaining([
                {
                  bool: {
                    should: [
                      { match_bool_prefix: { title: { query: 'sales rep', operator: 'and' } } },
                      {
                        prefix: {
                          'title.keyword': { value: 'sales rep', boost: 2, case_insensitive: true },
                        },
                      },
                      {
                        prefix: {
                          'title.keyword': {
                            value: 'sales rep ',
                            boost: 5,
                            case_insensitive: true,
                          },
                        },
                      },
                    ],
                    minimum_should_match: 1,
                  },
                },
              ]),
            }),
          }),
        })
      );
    });

    it('omits the must clause for a whitespace-only query', async () => {
      mockEsClient.search.mockResolvedValue({ hits: { hits: [] } });

      await client.search({ query: '   ' });

      expect(mockEsClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          query: expect.objectContaining({
            bool: expect.objectContaining({ must: [] }),
          }),
        })
      );
    });

    it('shares the same space, read-access, and sub-agent filters as list', async () => {
      agentRegistry.getIds.mockResolvedValue(['agent-1', 'agent-2']);
      mockEsClient.search.mockResolvedValue({ hits: { hits: [] } });

      await client.list();
      const listFilter = mockEsClient.search.mock.calls[0][0].query.bool.filter;

      mockEsClient.search.mockClear();
      await client.search({ query: 'anything' });
      const searchFilter = mockEsClient.search.mock.calls[0][0].query.bool.filter;

      expect(searchFilter).toEqual(listFilter);
    });

    it('never sends a pinned filter', async () => {
      mockEsClient.search.mockResolvedValue({ hits: { hits: [] } });

      await client.search({ query: 'anything' });

      const filterArray: unknown[] = mockEsClient.search.mock.calls[0][0].query.bool.filter;
      expect(filterArray).not.toContainEqual({ term: { pinned: true } });
      expect(filterArray).not.toContainEqual({ bool: { must_not: { term: { pinned: true } } } });
    });

    it('sorts by _score, then updated_at, then created_at, all descending', async () => {
      mockEsClient.search.mockResolvedValue({ hits: { hits: [] } });

      await client.search({ query: 'anything' });

      expect(mockEsClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          sort: [
            { _score: { order: 'desc' } },
            { updated_at: { order: 'desc' } },
            { created_at: { order: 'desc' } },
          ],
        })
      );
    });

    it('sends from=0, size=50, and track_total_hits=10000 by default', async () => {
      mockEsClient.search.mockResolvedValue({
        hits: { hits: [], total: { value: 0, relation: 'eq' } },
      });

      await client.search({ query: 'anything' });

      expect(mockEsClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          from: 0,
          size: 50,
          track_total_hits: 10_000,
          seq_no_primary_term: true,
        })
      );
    });

    it('computes from = (page - 1) * perPage', async () => {
      mockEsClient.search.mockResolvedValue({
        hits: { hits: [], total: { value: 0, relation: 'eq' } },
      });

      await client.search({ query: 'anything', page: 3, perPage: 10 });

      expect(mockEsClient.search).toHaveBeenCalledWith(
        expect.objectContaining({ from: 20, size: 10 })
      );
    });

    it('returns total when hits.total is a plain number', async () => {
      mockEsClient.search.mockResolvedValue({ hits: { hits: [], total: 7 } });

      const result = await client.search({ query: 'anything' });

      expect(result.total).toBe(7);
    });

    it('returns total from hits.total.value when ES returns the object form', async () => {
      mockEsClient.search.mockResolvedValue({
        hits: { hits: [], total: { value: 42, relation: 'eq' } },
      });

      const result = await client.search({ query: 'anything' });

      expect(result.total).toBe(42);
    });

    it('caps total at 10000 when ES reports more via track_total_hits', async () => {
      mockEsClient.search.mockResolvedValue({
        hits: { hits: [], total: { value: 99_999, relation: 'gte' } },
      });

      const result = await client.search({ query: 'anything' });

      expect(result.total).toBe(10_000);
    });

    it('returns an empty result without querying conversations when the requested agent is inaccessible', async () => {
      agentRegistry.getIds.mockResolvedValue(['agent-1']);

      await expect(client.search({ query: 'anything', agentId: 'agent-2' })).resolves.toEqual({
        results: [],
        total: 0,
      });

      expect(mockEsClient.search).not.toHaveBeenCalled();
    });

    it('returns an empty result when the user cannot access any underlying agents', async () => {
      agentRegistry.getIds.mockResolvedValue([]);

      await expect(client.search({ query: 'anything' })).resolves.toEqual({
        results: [],
        total: 0,
      });

      expect(mockEsClient.search).not.toHaveBeenCalled();
    });

    it('maps hits to conversations with permissions, and no rounds or read_by', async () => {
      mockEsClient.search.mockResolvedValue({
        hits: { hits: [createConversationDocument()], total: { value: 1, relation: 'eq' } },
      });

      const { results } = await client.search({ query: 'anything' });

      expectNoReadByInList(results);
      expectOwnerPermissionsInList(results);
      expectNoRoundsInList(results);
    });

    // --- filter ---

    const searchFilterClauses = async (options: ConversationSearchOptions): Promise<unknown[]> => {
      mockEsClient.search.mockResolvedValue({ hits: { hits: [] } });

      await client.search(options);

      return mockEsClient.search.mock.calls[0][0].query.bool.filter;
    };

    it('appends the compiled filter to the access filters', async () => {
      const withoutFilter = await searchFilterClauses({ query: 'anything' });

      mockEsClient.search.mockClear();
      const withFilter = await searchFilterClauses({
        query: 'anything',
        filter: 'attachment_type: alert',
      });

      expect(withFilter).toEqual([
        ...withoutFilter,
        {
          bool: {
            should: [{ term: { 'attachments.type': { value: 'alert' } } }],
            minimum_should_match: 1,
          },
        },
      ]);
    });

    it('accepts a pre-built filter AST as well as a KQL string', async () => {
      const fromString = await searchFilterClauses({ filter: 'attachment_type: alert' });

      mockEsClient.search.mockClear();
      const fromNode = await searchFilterClauses({
        filter: nodeBuilder.is('attachment_type', 'alert'),
      });

      expect(fromNode).toEqual(fromString);
    });

    it('searches by filter alone, with no query', async () => {
      const filterClauses = await searchFilterClauses({ filter: 'status: completed' });

      expect(filterClauses).toContainEqual({
        bool: {
          should: [{ term: { status: { value: 'completed' } } }],
          minimum_should_match: 1,
        },
      });
      expect(mockEsClient.search.mock.calls[0][0].query.bool.must).toEqual([]);
    });

    it('sorts by the requested field alone when no query narrows relevance', async () => {
      mockEsClient.search.mockResolvedValue({ hits: { hits: [] } });

      await client.search({ filter: 'status: completed' });

      expect(mockEsClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          sort: [{ updated_at: { order: 'desc' } }, { created_at: { order: 'desc' } }],
        })
      );
    });

    it('applies an explicit sort instead of relevance when a query is present', async () => {
      mockEsClient.search.mockResolvedValue({ hits: { hits: [] } });

      await client.search({ query: 'anything', sort: { field: 'created_at', order: 'asc' } });

      expect(mockEsClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          sort: [{ created_at: { order: 'asc' } }],
        })
      );
    });

    it('rejects an invalid filter before touching Elasticsearch', async () => {
      await expect(client.search({ filter: 'space: default' })).rejects.toThrow(
        /Invalid filter field "space"/
      );

      expect(agentRegistry.getIds).not.toHaveBeenCalled();
      expect(mockEsClient.search).not.toHaveBeenCalled();
    });
  });

  describe('bulkGet', () => {
    it('keys results by conversation id, independently of the order hits come back in', async () => {
      mockEsClient.search.mockResolvedValue({
        hits: {
          hits: [
            createConversationDocument({ id: 'conversation-2', title: 'Second' }),
            createConversationDocument({ id: 'conversation-1', title: 'First' }),
          ],
        },
      });

      const result = await client.bulkGet(['conversation-1', 'conversation-2']);

      expect(result.size).toBe(2);
      expect(result.get('conversation-1')?.title).toBe('First');
      expect(result.get('conversation-2')?.title).toBe('Second');
    });

    it('sends a single ids clause alongside the shared access filters', async () => {
      mockEsClient.search.mockResolvedValue({ hits: { hits: [] } });

      await client.bulkGet(['conversation-1', 'conversation-2']);

      const { query } = mockEsClient.search.mock.calls[0][0];
      expect(query.bool.filter).toContainEqual({
        ids: { values: ['conversation-1', 'conversation-2'] },
      });
      // Space scoping, read access and the thread exclusion still apply, on top of the ids clause.
      expect(query.bool.filter).toHaveLength(4);
    });

    it('resolves sub-agent conversations, unlike the list surfaces', async () => {
      mockEsClient.search.mockResolvedValue({ hits: { hits: [] } });

      await client.bulkGet(['conversation-1']);

      const { query } = mockEsClient.search.mock.calls[0][0];
      expect(query.bool.filter).not.toContainEqual({
        bool: { must_not: [{ exists: { field: 'parent_conversation' } }] },
      });
    });

    it('drops threads on purpose: their access follows a parent the read filter cannot see', async () => {
      mockEsClient.search.mockResolvedValue({ hits: { hits: [] } });

      await client.bulkGet(['conversation-1']);

      const { query } = mockEsClient.search.mock.calls[0][0];
      expect(query.bool.filter).toContainEqual({
        bool: {
          must_not: [
            { term: { 'parent_conversation.relation': ConversationParentRelation.thread } },
          ],
        },
      });
    });

    it('returns the parent link so callers can tell sub-agent conversations apart', async () => {
      mockEsClient.search.mockResolvedValue({
        hits: {
          hits: [
            createConversationDocument({ id: 'conversation-parent' }),
            createConversationDocument({
              id: 'conversation-child',
              parentConversation: {
                id: 'conversation-parent',
                relation: ConversationParentRelation.subagent,
              },
            }),
          ],
        },
      });

      const result = await client.bulkGet(['conversation-parent', 'conversation-child']);

      expect(mockEsClient.search.mock.calls[0][0]._source).toContain('parent_conversation');
      expect(result.get('conversation-child')?.parent_conversation).toEqual({
        id: 'conversation-parent',
        relation: ConversationParentRelation.subagent,
      });
      expect(result.get('conversation-parent')?.parent_conversation).toBeUndefined();
    });

    it('sizes the query to the id count and does not track totals', async () => {
      mockEsClient.search.mockResolvedValue({ hits: { hits: [] } });

      await client.bulkGet(['conversation-1', 'conversation-2', 'conversation-3']);

      expect(mockEsClient.search).toHaveBeenCalledWith(
        expect.objectContaining({ size: 3, track_total_hits: false })
      );
      expect(mockEsClient.search.mock.calls[0][0]).not.toHaveProperty('from');
    });

    it('omits ids that did not resolve rather than erroring', async () => {
      mockEsClient.search.mockResolvedValue({
        hits: { hits: [createConversationDocument({ id: 'conversation-1' })] },
      });

      const result = await client.bulkGet(['conversation-1', 'missing']);

      expect(result.size).toBe(1);
      expect(result.has('missing')).toBe(false);
    });

    it('returns an empty map for an empty id array without querying Elasticsearch', async () => {
      await expect(client.bulkGet([])).resolves.toEqual(new Map());

      expect(mockEsClient.search).not.toHaveBeenCalled();
    });

    it('returns an empty map when the user cannot access any underlying agents', async () => {
      agentRegistry.getIds.mockResolvedValue([]);

      await expect(client.bulkGet(['conversation-1'])).resolves.toEqual(new Map());

      expect(mockEsClient.search).not.toHaveBeenCalled();
    });

    it('rejects more ids than the maximum before touching Elasticsearch', async () => {
      const ids = Array.from(
        { length: CONVERSATION_BULK_GET_MAX_IDS + 1 },
        (_, index) => `conversation-${index}`
      );

      await expect(client.bulkGet(ids)).rejects.toThrow(/Too many conversation ids/);

      expect(agentRegistry.getIds).not.toHaveBeenCalled();
      expect(mockEsClient.search).not.toHaveBeenCalled();
    });

    it('returns rounds-less rows carrying active attachment summaries', async () => {
      mockEsClient.search.mockResolvedValue({
        hits: {
          hits: [
            createConversationDocument({
              id: 'conversation-1',
              attachments: [
                { id: 'att-1', type: 'text', versions: [], current_version: 1 },
                { id: 'att-2', type: 'esql', versions: [], current_version: 1, active: false },
              ],
            }),
          ],
        },
      });

      const result = await client.bulkGet(['conversation-1']);
      const conversation = result.get('conversation-1');

      expectNoRoundsInList([conversation]);
      expect(conversation?.attachments).toEqual([{ id: 'att-1', type: 'text' }]);
    });

    it('requests attachment identity without version content in _source', async () => {
      mockEsClient.search.mockResolvedValue({ hits: { hits: [] } });

      await client.bulkGet(['conversation-1']);

      const { _source: sourceFields } = mockEsClient.search.mock.calls[0][0];
      expect(sourceFields).toEqual(
        expect.arrayContaining(['attachments.id', 'attachments.type', 'attachments.active'])
      );
      expect(sourceFields).not.toContain('attachments');
      expect(sourceFields).not.toContain('conversation_rounds');
    });
  });

  describe('get', () => {
    it('returns a public non-owner conversation when the user can use the agent', async () => {
      mockGetDocumentResponse(
        createConversationDocument({
          userId: 'other-user-id',
          username: 'other-user',
          accessMode: ConversationAccessControlMode.Public,
        })
      );

      const result = await client.get('conversation-1');

      expectNoReadBy(result);
      expectParticipantPermissions(result);
      expect(agentRegistry.get).toHaveBeenCalledWith('agent-1', { access: 'use' });
      expect(result.id).toBe('conversation-1');
    });

    it('resolves the agent for the service account a bound run executes as', async () => {
      const boundRunClient = createClient({
        space: testSpace,
        logger: loggerMock.create(),
        esClient: mockRawEsClient as unknown as ElasticsearchClient,
        executionClient: mockExecutionClient as unknown as AgentExecutionClient,
        agentRegistry: agentRegistry as unknown as AgentRegistry,
        conversationEvents: mockConversationEvents,
        user: { id: 'user-1', username: 'test-user', isAdmin: false },
        runAs: 'kibana/sa-1',
      });
      mockGetDocumentResponse(createConversationDocument());

      await boundRunClient.get('conversation-1');

      expect(agentRegistry.get).toHaveBeenCalledWith('agent-1', {
        access: 'use',
        runAs: 'kibana/sa-1',
      });
    });

    it('returns not found when conversation access passes but agent use access fails', async () => {
      agentRegistry.get.mockRejectedValue(createAgentNotFoundError({ agentId: 'agent-1' }));
      mockGetDocumentResponse(
        createConversationDocument({
          userId: 'other-user-id',
          username: 'other-user',
          accessMode: ConversationAccessControlMode.Public,
        })
      );

      await expect(client.get('conversation-1')).rejects.toMatchObject({
        message: 'Conversation conversation-1 not found',
      });
    });

    it('returns not found for owned conversations when agent use access fails', async () => {
      agentRegistry.get.mockRejectedValue(createAgentNotFoundError({ agentId: 'agent-1' }));
      mockGetDocumentResponse(createConversationDocument());

      await expect(client.get('conversation-1')).rejects.toMatchObject({
        message: 'Conversation conversation-1 not found',
      });

      expect(agentRegistry.get).toHaveBeenCalledWith('agent-1', { access: 'use' });
    });

    it('returns not found when the underlying agent is unavailable', async () => {
      agentRegistry.get.mockRejectedValue(createAgentUnavailableError({ agentId: 'agent-1' }));
      mockGetDocumentResponse(createConversationDocument());

      await expect(client.get('conversation-1')).rejects.toMatchObject({
        message: 'Conversation conversation-1 not found',
      });
    });
  });

  describe('exists', () => {
    it('returns true when the document exists, even when owned by another user and private', async () => {
      mockGetDocumentResponse(
        createConversationDocument({
          userId: 'other-user-id',
          username: 'other-user',
          accessMode: ConversationAccessControlMode.Private,
        })
      );

      await expect(client.exists('conversation-1')).resolves.toBe(true);
      expect(mockRawEsClient.get).toHaveBeenCalledWith({
        index: TEST_CONVERSATION_INDEX,
        id: 'conversation-1',
      });
    });

    it('returns true when the document exists but agent use access fails', async () => {
      agentRegistry.get.mockRejectedValue(createAgentNotFoundError({ agentId: 'agent-1' }));
      mockGetDocumentResponse(createConversationDocument());

      await expect(client.exists('conversation-1')).resolves.toBe(true);
    });

    it('returns false when no document exists', async () => {
      mockGetDocumentNotFound();

      await expect(client.exists('conversation-1')).resolves.toBe(false);
    });

    it('propagates Elasticsearch read failures', async () => {
      const error = new Error('read timeout');
      mockRawEsClient.get.mockRejectedValue(error);

      await expect(client.exists('conversation-1')).rejects.toBe(error);
    });
  });

  // Reads-by-id go through `esClient.get` (no space filter), so cross-space isolation is enforced
  // in application code inside `getDocument`. These tests lock in that guarantee, which used to
  // come for free from the DSL `createSpaceDslFilter`.
  describe('getAuthor', () => {
    const createClientForUser = (user: {
      id?: string;
      username: string;
      type?: 'user' | 'service_account';
    }) =>
      createClient({
        space: testSpace,
        logger: loggerMock.create(),
        esClient: mockRawEsClient as unknown as ElasticsearchClient,
        executionClient: mockExecutionClient as unknown as AgentExecutionClient,
        agentRegistry: agentRegistry as unknown as AgentRegistry,
        conversationEvents: mockConversationEvents,
        user: { ...user, isAdmin: false },
      });

    it('prefers the origin author over the client user', () => {
      const originAuthor = { id: 'U123', username: 'jane', full_name: 'Jane Doe' };

      expect(client.getAuthor(originAuthor)).toEqual(originAuthor);
    });

    it('attributes the round to the client user', () => {
      expect(client.getAuthor()).toEqual({ id: 'user-1', username: 'test-user' });
    });

    it('assigns no author when the user has no profile id', () => {
      expect(createClientForUser({ username: 'test-user' }).getAuthor()).toBeUndefined();
    });

    it('types a service account author', () => {
      const serviceAccount = {
        id: 'service_account:kibana/automation',
        username: 'kibana/automation',
        type: 'service_account' as const,
      };

      expect(createClientForUser(serviceAccount).getAuthor()).toEqual(serviceAccount);
    });

    describe('author decoration', () => {
      const serviceAccount = {
        id: 'service_account:kibana/automation',
        username: 'kibana/automation',
        type: 'service_account' as const,
      };
      const decoration = { full_name: 'Attack Discovery Review' };

      it('names a service account from the decoration', () => {
        expect(createClientForUser(serviceAccount).getAuthor(undefined, decoration)).toEqual({
          ...serviceAccount,
          full_name: 'Attack Discovery Review',
        });
      });

      it('drops the decoration for an interactive user', () => {
        expect(client.getAuthor(undefined, decoration)).toEqual({
          id: 'user-1',
          username: 'test-user',
        });
      });

      it('still prefers the origin author over the decoration', () => {
        const originAuthor = { id: 'U123', username: 'jane', full_name: 'Jane Doe' };

        expect(createClientForUser(serviceAccount).getAuthor(originAuthor, decoration)).toEqual(
          originAuthor
        );
      });

      it('assigns no author when the user has no profile id, decoration or not', () => {
        expect(
          createClientForUser({ username: 'kibana/automation', type: 'service_account' }).getAuthor(
            undefined,
            decoration
          )
        ).toBeUndefined();
      });
    });
  });

  describe('space isolation for reads-by-id', () => {
    const createClientInSpace = (space: string) =>
      createClient({
        space,
        logger: loggerMock.create(),
        esClient: mockRawEsClient as unknown as ElasticsearchClient,
        executionClient: mockExecutionClient as unknown as AgentExecutionClient,
        agentRegistry: agentRegistry as unknown as AgentRegistry,
        conversationEvents: mockConversationEvents,
        user: { id: 'user-1', username: 'test-user', isAdmin: false },
      });

    it('treats a doc from a different space as not-found for a non-default-space client', async () => {
      const otherSpaceClient = createClientInSpace('team-a');
      mockGetDocumentResponse(createConversationDocument({ space: 'team-b' }));

      await expect(otherSpaceClient.get('conversation-1')).rejects.toMatchObject({
        message: 'Conversation conversation-1 not found',
      });
      await expect(otherSpaceClient.exists('conversation-1')).resolves.toBe(false);
    });

    it('treats a doc without a space field as not-found for a non-default-space client', async () => {
      const otherSpaceClient = createClientInSpace('team-a');
      mockGetDocumentResponse(createConversationDocument({ hasSpace: false }));

      await expect(otherSpaceClient.get('conversation-1')).rejects.toMatchObject({
        message: 'Conversation conversation-1 not found',
      });
      await expect(otherSpaceClient.exists('conversation-1')).resolves.toBe(false);
    });

    it('treats a doc from a non-default space as not-found for a default-space client', async () => {
      mockGetDocumentResponse(createConversationDocument({ space: 'team-a' }));

      await expect(client.get('conversation-1')).rejects.toMatchObject({
        message: 'Conversation conversation-1 not found',
      });
      await expect(client.exists('conversation-1')).resolves.toBe(false);
    });

    it('accepts a doc without a space field for a default-space client (legacy pre-space docs)', async () => {
      mockGetDocumentResponse(createConversationDocument({ hasSpace: false }));

      await expect(client.exists('conversation-1')).resolves.toBe(true);
    });
  });

  describe('create', () => {
    beforeEach(() => {
      mockEsClient.index.mockResolvedValue({ result: 'created', _seq_no: 0, _primary_term: 1 });
      mockGetReturnsIndexedDocument();
    });

    it('indexes with op_type create so existing conversations are never overwritten', async () => {
      const result = await client.create(
        {
          id: 'conversation-1',
          title: 'Conversation 1',
          agent_id: 'agent-1',
          rounds: [],
        },
        { source: 'http_api' }
      );

      expect(mockEsClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'conversation-1',
          op_type: 'create',
        })
      );
      expectNoReadBy(result);
    });

    it('forces an immediate refresh instead of waiting for the scheduled one', async () => {
      await client.create(
        {
          id: 'conversation-1',
          title: 'Conversation 1',
          agent_id: 'agent-1',
          rounds: [],
        },
        { source: 'http_api' }
      );

      expect(mockEsClient.index).toHaveBeenCalledWith(expect.objectContaining({ refresh: true }));
    });

    it('reads the created conversation back by id through the converse access gate', async () => {
      const result = await client.create(
        {
          id: 'conversation-1',
          title: 'Conversation 1',
          agent_id: 'agent-1',
          rounds: [],
        },
        { source: 'http_api' }
      );

      // The response is built from a read-after-write, not from the request payload, so it goes
      // through the same raw `get` and agent `use` check as `client.get`.
      expect(mockRawEsClient.get).toHaveBeenCalledWith({
        index: TEST_CONVERSATION_INDEX,
        id: 'conversation-1',
      });
      expect(agentRegistry.get).toHaveBeenCalledWith('agent-1', { access: 'use' });
      expect(result).toMatchObject({
        id: 'conversation-1',
        title: 'Conversation 1',
        agent_id: 'agent-1',
        user: { id: 'user-1', username: 'test-user' },
        rounds: [],
        events: [
          expect.objectContaining({ type: ConversationActivityEventType.conversationCreated }),
        ],
        schema_version: CONVERSATION_SCHEMA_VERSION,
        read: false,
        pinned: false,
        read_only: false,
      });
      expect(result.created_at).toBe(result.updated_at);
      expectOwnerPermissions(result);
      expectNoReadBy(result);
    });

    it('returns the same shape as get for the created conversation', async () => {
      const created = await client.create(
        {
          id: 'conversation-1',
          title: 'Conversation 1',
          agent_id: 'agent-1',
          rounds: [],
        },
        { source: 'http_api' }
      );

      const { document: indexedDoc } = mockEsClient.index.mock.calls[0][0] as {
        document: Document['_source'];
      };
      mockGetDocumentResponse({
        _id: 'conversation-1',
        _seq_no: 0,
        _primary_term: 1,
        _source: indexedDoc,
      });

      await expect(client.get('conversation-1')).resolves.toEqual(created);
    });

    it('fails when the index response carries no version metadata', async () => {
      mockEsClient.index.mockResolvedValueOnce({ result: 'created' });

      await expect(
        client.create(
          {
            id: 'conversation-1',
            title: 'Conversation 1',
            agent_id: 'agent-1',
            rounds: [],
          },
          { source: 'http_api' }
        )
      ).rejects.toThrow('Conversation conversation-1 was indexed without version metadata');
    });

    it('throws an already-exists error when the id already exists', async () => {
      const conflictError = Object.assign(new Error('version conflict'), { statusCode: 409 });
      mockEsClient.index.mockRejectedValueOnce(conflictError);

      await expect(
        client.create(
          {
            id: 'conversation-1',
            title: 'Conversation 1',
            agent_id: 'agent-1',
            rounds: [],
          },
          { source: 'http_api' }
        )
      ).rejects.toMatchObject({
        message: 'Conversation conversation-1 already exists',
      });
    });

    it('propagates non-conflict index failures', async () => {
      const error = new Error('index unavailable');
      mockEsClient.index.mockRejectedValueOnce(error);

      await expect(
        client.create(
          {
            id: 'conversation-1',
            title: 'Conversation 1',
            agent_id: 'agent-1',
            rounds: [],
          },
          { source: 'http_api' }
        )
      ).rejects.toBe(error);
    });

    it('serializes caller-supplied TOGGLE and NUMBER metadata to strings before indexing', async () => {
      const template: ConversationTemplate = {
        id: 'tmpl-serialize',
        version: 1,
        name: 'Serialize test template',
        description: '',
        fields: {
          flag: { input_type: 'TOGGLE', required: false },
          count: { input_type: 'NUMBER', required: false },
        },
      };
      getTemplateMock.mockReturnValue(template);

      await client.create(
        {
          id: 'conversation-1',
          title: 'Conversation 1',
          agent_id: 'agent-1',
          rounds: [],
          template_id: 'tmpl-serialize',
          metadata: { flag: true, count: 42 },
        },
        { source: 'http_api' }
      );

      const { document: indexedDoc } = mockEsClient.index.mock.calls[0][0] as {
        document: Record<string, unknown>;
      };
      // Values must be stored as strings so the flattened field stays string-only.
      expect((indexedDoc.metadata as Record<string, unknown>).flag).toBe('true');
      expect((indexedDoc.metadata as Record<string, unknown>).count).toBe('42');
    });
  });

  describe('getByOrigin', () => {
    it('does not return an owned conversation whose agent the caller can no longer use', async () => {
      const document = createConversationDocument();
      mockEsClient.search.mockResolvedValueOnce({
        hits: {
          hits: [document],
        },
      });
      mockGetDocumentResponseOnce(document);
      agentRegistry.get.mockRejectedValue(createAgentNotFoundError({ agentId: 'agent-1' }));

      const result = await client.getByOrigin({
        external_conversation_id: 'team:T123/channel:C123/thread:1712345678.000100',
      });

      expect(result).toBeUndefined();
      expect(agentRegistry.get).toHaveBeenCalledWith('agent-1', { access: 'use' });
    });

    it('finds a conversation by first-class origin in the current space', async () => {
      const document = createConversationDocument();
      mockEsClient.search.mockResolvedValueOnce({
        hits: {
          hits: [document],
        },
      });
      mockGetDocumentResponseOnce(document);

      const result = await client.getByOrigin({
        external_conversation_id: 'team:T123/channel:C123/thread:1712345678.000100',
      });

      expectNoReadBy(result);
      expect(result?.id).toBe('conversation-1');
      expect(mockEsClient.search).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          seq_no_primary_term: true,
          query: {
            bool: {
              filter: [
                expect.any(Object),
                {
                  term: {
                    'origin.external_conversation_id':
                      'team:T123/channel:C123/thread:1712345678.000100',
                  },
                },
                {
                  bool: {
                    should: [
                      { term: { user_id: 'user-1' } },
                      {
                        bool: {
                          must_not: { exists: { field: 'user_id' } },
                          filter: { term: { user_name: 'test-user' } },
                        },
                      },
                    ],
                    minimum_should_match: 1,
                  },
                },
              ],
            },
          },
        })
      );
    });
  });

  describe('update', () => {
    it('remains owner-only by default for public conversations', async () => {
      mockGetDocumentResponse(
        createConversationDocument({
          userId: 'other-user-id',
          username: 'other-user',
          accessMode: ConversationAccessControlMode.Public,
        })
      );

      await expect(
        client.update({ id: 'conversation-1', title: 'Updated title' }, { source: 'http_api' })
      ).rejects.toThrow('Conversation conversation-1 not found');

      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('allows the owner to rename with rename access', async () => {
      mockGetDocumentResponse(createConversationDocument());

      const result = await client.update(
        { id: 'conversation-1', title: 'Renamed' },
        { access: 'rename', source: 'http_api' }
      );

      expect(mockEsClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'conversation-1',
          document: expect.objectContaining({ title: 'Renamed' }),
        })
      );
      expectNoReadBy(result);
      expect(result.title).toBe('Renamed');
    });

    it('bumps updated_at when the conversation content changes', async () => {
      mockGetDocumentResponse(createConversationDocument());

      await client.update(
        { id: 'conversation-1', title: 'Renamed' },
        { access: 'rename', source: 'http_api' }
      );

      const { document } = mockEsClient.index.mock.calls[0][0];
      expectUpdatedAtBumped(document);
      expect(new Date(document.updated_at).getTime()).toBeGreaterThan(
        new Date(CONVERSATION_UPDATED_AT).getTime()
      );
    });

    it('keeps updated_at when a write only changes per-user fields', async () => {
      mockGetDocumentResponse(createConversationDocument({ readBy: [] }));

      await client.markRead('conversation-1', true);

      const { document } = mockEsClient.index.mock.calls[0][0];
      expect(document.updated_at).toBe(CONVERSATION_UPDATED_AT);
    });

    it('preserves legacy owner read state when renaming before read_by exists', async () => {
      mockGetDocumentResponse(createConversationDocument({ read: true, hasReadBy: false }));

      const result = await client.update(
        { id: 'conversation-1', title: 'Renamed' },
        { access: 'rename', source: 'http_api' }
      );

      const { document } = mockEsClient.index.mock.calls[0][0];
      expect(document.read).toBeUndefined();
      expect(document.read_by).toEqual([{ userId: 'user-1' }]);
      expectNoReadBy(result);
      expect(result.read).toBe(true);
    });

    it('denies rename access to a public non-owner conversation', async () => {
      mockGetDocumentResponse(
        createConversationDocument({
          userId: 'other-user-id',
          username: 'other-user',
          accessMode: ConversationAccessControlMode.Public,
        })
      );

      await expect(
        client.update(
          { id: 'conversation-1', title: 'Renamed' },
          { access: 'rename', source: 'http_api' }
        )
      ).rejects.toThrow('Conversation conversation-1 not found');

      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('preserves the original owner when a non-owner writes with converse access', async () => {
      mockGetDocumentResponse(
        createConversationDocument({
          userId: 'other-user-id',
          username: 'other-user',
          accessMode: ConversationAccessControlMode.Public,
        })
      );

      await client.update(
        { id: 'conversation-1', title: 'Updated title' },
        { access: 'converse', source: 'http_api' }
      );

      // Holds because `toEs` takes no caller; pinned so a `currentUser` argument cannot slip in.
      expect(mockEsClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({
            user_id: 'other-user-id',
            user_name: 'other-user',
          }),
        })
      );
    });

    it('returns not found for converse updates when agent use access fails', async () => {
      agentRegistry.get.mockRejectedValue(createAgentNotFoundError({ agentId: 'agent-1' }));
      mockGetDocumentResponse(
        createConversationDocument({
          userId: 'other-user-id',
          username: 'other-user',
          accessMode: ConversationAccessControlMode.Public,
        })
      );

      await expect(
        client.update(
          { id: 'conversation-1', title: 'Updated title' },
          { access: 'converse', source: 'http_api' }
        )
      ).rejects.toThrow('Conversation conversation-1 not found');

      expect(agentRegistry.get).toHaveBeenCalledWith('agent-1', { access: 'use' });
      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('returns not found for owned converse updates when agent use access fails', async () => {
      agentRegistry.get.mockRejectedValue(createAgentNotFoundError({ agentId: 'agent-1' }));
      mockGetDocumentResponse(createConversationDocument());

      await expect(
        client.update(
          { id: 'conversation-1', title: 'Updated title' },
          { access: 'converse', source: 'http_api' }
        )
      ).rejects.toThrow('Conversation conversation-1 not found');

      expect(agentRegistry.get).toHaveBeenCalledWith('agent-1', { access: 'use' });
      expect(mockEsClient.index).not.toHaveBeenCalled();
    });
  });

  describe('optimistic concurrency control', () => {
    it('reads the document by id via the raw ES get API', async () => {
      mockGetDocumentResponse(createConversationDocument());

      await client.update({ id: 'conversation-1', title: 'Updated title' }, { source: 'http_api' });

      expect(mockRawEsClient.get).toHaveBeenCalledWith({
        index: TEST_CONVERSATION_INDEX,
        id: 'conversation-1',
      });
    });

    it('passes the version read from the document to the write', async () => {
      mockGetDocumentResponse(createConversationDocument({ seqNo: 42, primaryTerm: 7 }));

      await client.update({ id: 'conversation-1', title: 'Updated title' }, { source: 'http_api' });

      expect(mockEsClient.index).toHaveBeenCalledWith(
        expect.objectContaining({ if_seq_no: 42, if_primary_term: 7 })
      );
    });

    it('refuses to write when the read returned no version metadata', async () => {
      mockGetDocumentResponse(createConversationDocument({ versioned: false }));

      await expect(
        client.update({ id: 'conversation-1', title: 'x' }, { source: 'http_api' })
      ).rejects.toThrow(/read without version metadata/);
      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('surfaces a write conflict as a conversation write conflict error', async () => {
      mockGetDocumentResponse(createConversationDocument());
      mockEsClient.index.mockRejectedValue(createConflictError());

      const error = await client
        .update({ id: 'conversation-1', title: 'x' }, { source: 'http_api' })
        .catch((e) => e);

      expect(isConversationWriteConflictError(error)).toBe(true);
      expect(error.meta.statusCode).toBe(409);
    });

    it('does not retry by default, so a payload built from a stale read is not re-applied', async () => {
      mockGetDocumentResponse(createConversationDocument());
      mockEsClient.index.mockRejectedValue(createConflictError());

      await expect(
        client.update({ id: 'conversation-1', title: 'x' }, { source: 'http_api' })
      ).rejects.toThrow();

      expect(mockEsClient.index).toHaveBeenCalledTimes(1);
    });

    it('re-applies the requested read state over the fresh document when retrying after conflict', async () => {
      mockGetDocumentResponseOnce(createConversationDocument());
      // a round landed first, adding a round and marking the conversation unread
      mockGetDocumentResponse(
        createConversationDocument({
          seqNo: 2,
          read: false,
          readBy: [],
          rounds: [createRound({ id: 'round-concurrent' })],
        })
      );
      mockEsClient.index.mockRejectedValueOnce(createConflictError());
      mockEsClient.index.mockResolvedValue({ _seq_no: 3, _primary_term: 1 });

      const result = await client.markRead('conversation-1', true);

      expect(mockEsClient.index).toHaveBeenCalledTimes(2);

      const { document } = mockEsClient.index.mock.calls[1][0];
      expect(document.read_by).toEqual([{ userId: 'user-1' }]);
      // the concurrently written round is preserved
      expect(document.conversation_rounds).toHaveLength(1);
      expectNoReadBy(result);
      expect(result.read).toBe(true);
    });
  });

  describe('markRead', () => {
    it('adds only the calling user to read_by', async () => {
      mockGetDocumentResponse(
        createConversationDocument({
          userId: 'other-user-id',
          username: 'other-user',
          accessMode: ConversationAccessControlMode.Public,
          readBy: [],
        })
      );

      const result = await client.markRead('conversation-1', true);

      const { document } = mockEsClient.index.mock.calls[0][0];
      expect(document.read_by).toEqual([{ userId: 'user-1' }]);
      expectNoReadBy(result);
      expect(result.read).toBe(true);
    });

    it('keeps updated_at when marking read or unread', async () => {
      mockGetDocumentResponse(createConversationDocument({ readBy: [] }));

      await client.markRead('conversation-1', true);

      mockGetDocumentResponse(createConversationDocument({ readBy: [{ userId: 'user-1' }] }));

      await client.markRead('conversation-1', false);

      const [{ document: markedRead }, { document: markedUnread }] =
        mockEsClient.index.mock.calls.map(([params]) => params);
      expect(markedRead.updated_at).toBe(CONVERSATION_UPDATED_AT);
      expect(markedUnread.updated_at).toBe(CONVERSATION_UPDATED_AT);
    });

    it('does not clobber read_by entries written by another user', async () => {
      mockGetDocumentResponseOnce(createConversationDocument());
      // another user marked it read concurrently
      mockGetDocumentResponse(
        createConversationDocument({
          seqNo: 2,
          readBy: [{ userId: 'other-user-id' }],
        })
      );
      mockEsClient.index.mockRejectedValueOnce(createConflictError());
      mockEsClient.index.mockResolvedValue({ _seq_no: 3, _primary_term: 1 });

      await client.markRead('conversation-1', true);

      const { document } = mockEsClient.index.mock.calls[1][0];
      expect(document.read_by).toEqual(
        expect.arrayContaining([{ userId: 'other-user-id' }, { userId: 'user-1' }])
      );
    });

    it('removes only the calling user when marking unread', async () => {
      mockGetDocumentResponse(
        createConversationDocument({
          readBy: [{ userId: 'user-1' }, { userId: 'other-id' }],
        })
      );

      await client.markRead('conversation-1', false);

      const { document } = mockEsClient.index.mock.calls[0][0];
      expect(document.read_by).toEqual([{ userId: 'other-id' }]);
    });

    it('is a no-op when the calling user has no stable id', async () => {
      mockGetDocumentResponse(
        createConversationDocument({
          readBy: [],
          accessMode: ConversationAccessControlMode.Public,
        })
      );

      client = createClient({
        space: testSpace,
        logger: loggerMock.create(),
        esClient: mockRawEsClient as unknown as ElasticsearchClient,
        executionClient: mockExecutionClient as unknown as AgentExecutionClient,
        agentRegistry: agentRegistry as unknown as AgentRegistry,
        conversationEvents: mockConversationEvents,
        user: { username: 'no-profile-user', isAdmin: false },
      });

      const result = await client.markRead('conversation-1', true);

      expectNoReadBy(result);
      const { document } = mockEsClient.index.mock.calls[0][0];
      expect(document.read_by).toEqual([]);
      expect(result.read).toBe(false);
    });
  });

  describe('setPinned', () => {
    it('adds only the calling user to pinned_by', async () => {
      mockGetDocumentResponse(
        createConversationDocument({
          userId: 'other-user-id',
          username: 'other-user',
          accessMode: ConversationAccessControlMode.Public,
          pinnedBy: [],
        })
      );

      const result = await client.setPinned('conversation-1', true);

      const { document } = mockEsClient.index.mock.calls[0][0];
      expect(document.pinned_by).toEqual([{ userId: 'user-1' }]);
      expectNoReadBy(result);
      expect(result.pinned).toBe(true);
    });

    it('keeps updated_at when pinning or unpinning', async () => {
      mockGetDocumentResponse(createConversationDocument({ pinnedBy: [] }));

      await client.setPinned('conversation-1', true);

      mockGetDocumentResponse(createConversationDocument({ pinnedBy: [{ userId: 'user-1' }] }));

      await client.setPinned('conversation-1', false);

      const [{ document: pinned }, { document: unpinned }] = mockEsClient.index.mock.calls.map(
        ([params]) => params
      );
      expect(pinned.updated_at).toBe(CONVERSATION_UPDATED_AT);
      expect(unpinned.updated_at).toBe(CONVERSATION_UPDATED_AT);
    });

    it('does not clobber pinned_by entries written by another user', async () => {
      mockGetDocumentResponseOnce(createConversationDocument({ pinnedBy: [] }));
      // another user pinned it concurrently
      mockGetDocumentResponse(
        createConversationDocument({
          seqNo: 2,
          pinnedBy: [{ userId: 'other-user-id' }],
        })
      );
      mockEsClient.index.mockRejectedValueOnce(createConflictError());
      mockEsClient.index.mockResolvedValue({ _seq_no: 3, _primary_term: 1 });

      await client.setPinned('conversation-1', true);

      const { document } = mockEsClient.index.mock.calls[1][0];
      expect(document.pinned_by).toEqual(
        expect.arrayContaining([{ userId: 'other-user-id' }, { userId: 'user-1' }])
      );
    });

    it('removes only the calling user when unpinning', async () => {
      mockGetDocumentResponse(
        createConversationDocument({
          pinnedBy: [{ userId: 'user-1' }, { userId: 'other-id' }],
        })
      );

      await client.setPinned('conversation-1', false);

      const { document } = mockEsClient.index.mock.calls[0][0];
      expect(document.pinned_by).toEqual([{ userId: 'other-id' }]);
    });

    it('is a no-op when the calling user has no stable id', async () => {
      mockGetDocumentResponse(
        createConversationDocument({
          pinnedBy: [],
          accessMode: ConversationAccessControlMode.Public,
        })
      );

      client = createClient({
        space: testSpace,
        logger: loggerMock.create(),
        esClient: mockRawEsClient as unknown as ElasticsearchClient,
        executionClient: mockExecutionClient as unknown as AgentExecutionClient,
        agentRegistry: agentRegistry as unknown as AgentRegistry,
        conversationEvents: mockConversationEvents,
        user: { username: 'no-profile-user', isAdmin: false },
      });

      const result = await client.setPinned('conversation-1', true);

      expectNoReadBy(result);
      const { document } = mockEsClient.index.mock.calls[0][0];
      expect(document.pinned_by).toEqual([]);
      expect(result.pinned).toBe(false);
    });
  });

  describe('updateRoundFeedback', () => {
    const executionId = 'round-1::execution';

    const makeTerminalEvent = (): ConversationEvent =>
      ({
        id: `${executionId}_terminated`,
        type: TimelineEventType.executionTerminated,
        created_at: '2025-01-01T00:00:00.000Z',
        actor: { type: EventActorType.agent, id: 'agent-1' },
        execution_id: executionId,
        trigger_event_id: 'round-1::user_message',
        data: {
          model_usage: {
            connector_id: 'connector-1',
            model: 'model-1',
            input_tokens: 1,
            output_tokens: 1,
            llm_calls: 1,
          },
          time_to_first_token: 1,
          time_to_last_token: 1,
          outcome: { type: 'responded', response: { message: 'ok' } },
        },
      }) as ConversationEvent;

    it('stores vote, chips, and comment on the conversation doc via OCC write', async () => {
      mockGetDocumentResponse(
        createConversationDocument({
          schemaVersion: CONVERSATION_SCHEMA_VERSION,
          events: [makeTerminalEvent()],
        })
      );

      await client.updateRoundFeedback('conversation-1', executionId, {
        vote: 'up',
        chips: ['useful'],
        comment: 'great answer',
      });

      expect(mockEsClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({
            feedback: {
              [executionId]: expect.objectContaining({
                vote: 'up',
                chips: ['useful'],
                comment: 'great answer',
                submitted_at: expect.any(String),
              }),
            },
          }),
        })
      );
    });

    it('keeps updated_at when submitting or retracting feedback', async () => {
      mockGetDocumentResponse(
        createConversationDocument({
          schemaVersion: CONVERSATION_SCHEMA_VERSION,
          events: [makeTerminalEvent()],
        })
      );

      await client.updateRoundFeedback('conversation-1', executionId, { vote: 'up' });

      const base = createConversationDocument({
        schemaVersion: CONVERSATION_SCHEMA_VERSION,
        events: [makeTerminalEvent()],
      });
      mockGetDocumentResponse({
        ...base,
        _source: {
          ...base._source!,
          feedback: {
            [executionId]: {
              vote: 'up',
              chips: [],
              comment: '',
              submitted_at: '2025-01-01T00:00:00.000Z',
            },
          },
        },
      } as Document);

      await client.updateRoundFeedback('conversation-1', executionId, { vote: null });

      const [{ document: submitted }, { document: retracted }] = mockEsClient.index.mock.calls.map(
        ([params]) => params
      );
      expect(submitted.updated_at).toBe(CONVERSATION_UPDATED_AT);
      expect(retracted.updated_at).toBe(CONVERSATION_UPDATED_AT);
    });

    it('throws not found when no terminal event matches the executionId', async () => {
      mockGetDocumentResponse(
        createConversationDocument({
          schemaVersion: CONVERSATION_SCHEMA_VERSION,
          events: [makeTerminalEvent()],
        })
      );

      await expect(
        client.updateRoundFeedback('conversation-1', 'nonexistent::execution', { vote: 'up' })
      ).rejects.toMatchObject({ message: 'Conversation conversation-1 not found' });

      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('removes the feedback entry on retract (vote: null)', async () => {
      const base = createConversationDocument({ schemaVersion: CONVERSATION_SCHEMA_VERSION });
      mockGetDocumentResponse({
        ...base,
        _source: {
          ...base._source!,
          feedback: {
            [executionId]: {
              vote: 'up',
              chips: [],
              comment: '',
              submitted_at: '2025-01-01T00:00:00.000Z',
            },
          },
        },
      } as Document);

      await client.updateRoundFeedback('conversation-1', executionId, { vote: null });

      expect(mockEsClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.not.objectContaining({ feedback: expect.anything() }),
        })
      );
    });

    it('is restricted to the conversation owner', async () => {
      mockGetDocumentResponse(
        createConversationDocument({
          userId: 'other-user-id',
          username: 'other-user',
          accessMode: ConversationAccessControlMode.Private,
          schemaVersion: CONVERSATION_SCHEMA_VERSION,
        })
      );

      await expect(
        client.updateRoundFeedback('conversation-1', executionId, { vote: 'up' })
      ).rejects.toMatchObject({ message: 'Conversation conversation-1 not found' });

      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('retries on a 409 conflict, re-reading the document with the updated sequence', async () => {
      mockGetDocumentResponseOnce(
        createConversationDocument({
          schemaVersion: CONVERSATION_SCHEMA_VERSION,
          events: [makeTerminalEvent()],
        })
      );
      mockGetDocumentResponse(
        createConversationDocument({
          seqNo: 2,
          schemaVersion: CONVERSATION_SCHEMA_VERSION,
          events: [makeTerminalEvent()],
        })
      );
      mockEsClient.index
        .mockRejectedValueOnce(createConflictError())
        .mockResolvedValue({ _seq_no: 3, _primary_term: 1 });

      await client.updateRoundFeedback('conversation-1', executionId, { vote: 'down' });

      expect(mockEsClient.index).toHaveBeenCalledTimes(2);
      expect(mockEsClient.index).toHaveBeenLastCalledWith(
        expect.objectContaining({ if_seq_no: 2, if_primary_term: 1 })
      );
    });

    it('throws a write conflict error once retries are exhausted', async () => {
      mockGetDocumentResponse(
        createConversationDocument({
          schemaVersion: CONVERSATION_SCHEMA_VERSION,
          events: [makeTerminalEvent()],
        })
      );
      mockEsClient.index.mockRejectedValue(createConflictError());

      const error = await client
        .updateRoundFeedback('conversation-1', executionId, { vote: 'up' })
        .catch((e) => e);

      expect(isConversationWriteConflictError(error)).toBe(true);
      expect(error.meta.statusCode).toBe(409);
    });
  });

  describe('delete', () => {
    it('remains owner-only for public conversations when the caller is not an admin', async () => {
      mockGetDocumentResponse(
        createConversationDocument({
          userId: 'other-user-id',
          username: 'other-user',
          accessMode: ConversationAccessControlMode.Public,
        })
      );

      await expect(client.delete('conversation-1')).rejects.toThrow(
        'Conversation conversation-1 not found'
      );

      expect(mockEsClient.delete).not.toHaveBeenCalled();
    });

    it('reads the conversation once', async () => {
      serveDocuments(createConversationDocument());
      mockEsClient.search.mockResolvedValue({ hits: { hits: [] } });
      mockEsClient.delete.mockResolvedValue({ result: 'deleted' });

      await client.delete('conversation-1');

      expect(mockRawEsClient.get).toHaveBeenCalledTimes(1);
    });

    it('returns true when the document was already deleted (404)', async () => {
      mockGetDocumentResponse(createConversationDocument());
      mockEsClient.search.mockResolvedValue({ hits: { hits: [] } });
      const notFoundError = Object.assign(new Error('not found'), { statusCode: 404 });
      mockEsClient.delete.mockRejectedValue(notFoundError);

      await expect(client.delete('conversation-1')).resolves.toBe(true);
    });

    it('rethrows non-404 errors from the delete call', async () => {
      mockGetDocumentResponse(createConversationDocument());
      mockEsClient.search.mockResolvedValue({ hits: { hits: [] } });
      const serverError = Object.assign(new Error('internal server error'), { statusCode: 500 });
      mockEsClient.delete.mockRejectedValue(serverError);

      await expect(client.delete('conversation-1')).rejects.toBe(serverError);
    });

    it('deletes child conversations before the parent', async () => {
      const parentConversation = {
        id: 'conversation-1',
        relation: ConversationParentRelation.subagent,
      };
      serveDocuments(
        createConversationDocument(),
        createConversationDocument({ id: 'conversation-child', parentConversation })
      );
      mockEsClient.search
        .mockResolvedValueOnce({
          hits: {
            hits: [
              { _id: 'conversation-child', _source: { parent_conversation: parentConversation } },
            ],
          },
        })
        .mockResolvedValueOnce({ hits: { hits: [] } });
      mockEsClient.delete.mockResolvedValue({ result: 'deleted' });

      await expect(client.delete('conversation-1')).resolves.toBe(true);

      expect(mockEsClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          _source: ['parent_conversation.id', 'parent_conversation.relation'],
        })
      );
      expect(mockEsClient.delete.mock.calls).toEqual([
        [{ id: 'conversation-child' }],
        [{ id: 'conversation-1' }],
      ]);
    });

    describe('emitConversationDeleted via event emitter', () => {
      const buildEventEmitter = () => ({
        emitMetadataPatched: jest.fn(),
        emitAttachmentEvents: jest.fn(),
        emitConversationUpdated: jest.fn(),
        emitConversationDeleted: jest.fn(),
      });

      const createClientWithEmitter = (eventEmitter: ReturnType<typeof buildEventEmitter>) =>
        createClient({
          space: testSpace,
          logger: loggerMock.create(),
          esClient: mockRawEsClient as unknown as ElasticsearchClient,
          executionClient: mockExecutionClient as unknown as AgentExecutionClient,
          agentRegistry: agentRegistry as unknown as AgentRegistry,
          conversationEvents: mockConversationEvents,
          user: { id: 'user-1', username: 'test-user', isAdmin: false },
          eventEmitter,
        });

      beforeEach(() => {
        mockGetDocumentResponse(createConversationDocument());
        mockEsClient.search.mockResolvedValue({ hits: { hits: [] } });
      });

      it('emits { conversationId, spaceId } when the storage result is "deleted"', async () => {
        const eventEmitter = buildEventEmitter();
        mockEsClient.delete.mockResolvedValue({ result: 'deleted' });

        await expect(createClientWithEmitter(eventEmitter).delete('conversation-1')).resolves.toBe(
          true
        );

        expect(eventEmitter.emitConversationDeleted).toHaveBeenCalledTimes(1);
        expect(eventEmitter.emitConversationDeleted).toHaveBeenCalledWith({
          conversationId: 'conversation-1',
          spaceId: testSpace,
        });
      });

      it('does not emit when the storage result is not "deleted"', async () => {
        const eventEmitter = buildEventEmitter();
        mockEsClient.delete.mockResolvedValue({ result: 'not_found' });

        await expect(createClientWithEmitter(eventEmitter).delete('conversation-1')).resolves.toBe(
          false
        );

        expect(eventEmitter.emitConversationDeleted).not.toHaveBeenCalled();
      });

      it('does not emit when the delete call returns a 404', async () => {
        const eventEmitter = buildEventEmitter();
        mockEsClient.delete.mockRejectedValue(
          Object.assign(new Error('not found'), { statusCode: 404 })
        );

        await expect(createClientWithEmitter(eventEmitter).delete('conversation-1')).resolves.toBe(
          true
        );

        expect(eventEmitter.emitConversationDeleted).not.toHaveBeenCalled();
      });

      it('emits once per cascaded child conversation', async () => {
        const eventEmitter = buildEventEmitter();
        mockEsClient.search
          .mockResolvedValueOnce({ hits: { hits: [{ _id: 'child-1' }, { _id: 'child-2' }] } })
          .mockResolvedValue({ hits: { hits: [] } });
        mockEsClient.delete.mockResolvedValue({ result: 'deleted' });

        await createClientWithEmitter(eventEmitter).delete('conversation-1');

        expect(eventEmitter.emitConversationDeleted).toHaveBeenCalledTimes(3);
        const emittedIds = eventEmitter.emitConversationDeleted.mock.calls
          .map(([payload]) => payload.conversationId)
          .sort();
        expect(emittedIds).toEqual(['child-1', 'child-2', 'conversation-1']);
        eventEmitter.emitConversationDeleted.mock.calls.forEach(([payload]) =>
          expect(payload.spaceId).toBe(testSpace)
        );
      });
    });
  });

  // ---------------------------------------------------------------------------
  // Template-related tests
  // ---------------------------------------------------------------------------

  const makeTemplate = (
    id: string,
    fields: ConversationTemplate['fields'] = {},
    version = 1
  ): ConversationTemplate => ({
    id,
    version,
    name: `Template ${id}`,
    description: 'A test template',
    fields,
  });

  const createConversationDocumentWithTemplate = ({
    templateId,
    templateVersion,
    metadata = {},
  }: {
    templateId?: string;
    templateVersion?: number;
    metadata?: Record<string, SerializedMetadataValue>;
  } = {}): Document =>
    ({
      _id: 'conversation-1',
      _seq_no: 1,
      _primary_term: 1,
      _source: {
        agent_id: 'agent-1',
        user_id: 'user-1',
        user_name: 'test-user',
        space: testSpace,
        title: 'Conversation 1',
        created_at: '2024-09-04T06:44:17.944Z',
        updated_at: '2025-08-04T06:44:19.123Z',
        read: false,
        conversation_rounds: [],
        access_control: { access_mode: ConversationAccessControlMode.Private },
        ...(templateId ? { template_id: templateId } : {}),
        ...(templateVersion !== undefined ? { template_version: templateVersion } : {}),
        ...(Object.keys(metadata).length ? { metadata } : {}),
      },
    }) as Document;

  describe('template metadata response conversion', () => {
    const template = makeTemplate('template-1', {
      enabled: { input_type: 'TOGGLE', description: 'Enabled' },
    });

    beforeEach(() => {
      getTemplateMock.mockReturnValue(template);
    });

    it('deserializes template metadata when getting a conversation', async () => {
      mockGetDocumentResponse(
        createConversationDocumentWithTemplate({
          templateId: template.id,
          metadata: { enabled: 'true' },
        })
      );

      await expect(client.get('conversation-1')).resolves.toMatchObject({
        metadata: { enabled: true },
      });
    });

    it('requests and deserializes template metadata when listing conversations', async () => {
      mockEsClient.search.mockResolvedValue({
        hits: {
          hits: [
            createConversationDocumentWithTemplate({
              templateId: template.id,
              metadata: { enabled: 'true' },
            }),
          ],
        },
      });

      await expect(client.list()).resolves.toMatchObject({
        results: [{ metadata: { enabled: true } }],
      });
      expect(mockEsClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          _source: expect.arrayContaining(['template_id', 'template_version', 'metadata']),
        })
      );
    });
  });

  describe('applyTemplate', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      mockEsClient.index.mockResolvedValue({});
    });

    it('refuses a thread, whose template follows its parent', async () => {
      getTemplateMock.mockReturnValue(makeTemplate('tmpl-a', {}));
      mockGetDocumentResponse(
        createConversationDocument({
          parentConversation: { id: 'parent-1', relation: ConversationParentRelation.thread },
        })
      );

      await expect(
        client.applyTemplate('conversation-1', 'tmpl-a', { source: 'http_api' })
      ).rejects.toThrow(/is a thread/);
      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('throws a bad-request error when the template id is unknown', async () => {
      getTemplateMock.mockReturnValue(undefined);
      mockGetDocumentResponse(createConversationDocumentWithTemplate());

      await expect(
        client.applyTemplate('conversation-1', 'unknown-template', { source: 'http_api' })
      ).rejects.toMatchObject({
        message: expect.stringContaining('Template not found'),
      });
      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('seeds template default values into metadata and stamps template_version', async () => {
      const template = makeTemplate(
        'tmpl-a',
        {
          severity: {
            input_type: 'SELECT',
            description: 'Severity',
            default_value: 'low',
            options: ['low', 'high'],
          },
          region: { input_type: 'TEXT', description: 'Region' }, // no default
        },
        2
      );
      getTemplateMock.mockReturnValue(template);
      mockGetDocumentResponse(createConversationDocumentWithTemplate());

      await client.applyTemplate('conversation-1', 'tmpl-a', { source: 'http_api' });

      expect(mockEsClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({
            metadata: { severity: 'low' }, // only the field with a default value
            template_id: 'tmpl-a',
            template_version: 2,
          }),
        })
      );
    });

    it('rejects switching to a different template (one template per conversation)', async () => {
      const templateA = makeTemplate('tmpl-a', {
        old_key: { input_type: 'TEXT', description: 'Old key', default_value: 'old_value' },
      });
      const templateB = makeTemplate('tmpl-b', {
        new_key: { input_type: 'TEXT', description: 'New key', default_value: 'new_value' },
      });

      getTemplateMock.mockImplementation((id: string) =>
        id === 'tmpl-a' ? templateA : id === 'tmpl-b' ? templateB : undefined
      );

      mockGetDocumentResponse(
        createConversationDocumentWithTemplate({
          templateId: 'tmpl-a',
          metadata: { old_key: 'old_value' },
        })
      );

      await expect(
        client.applyTemplate('conversation-1', 'tmpl-b', { source: 'http_api' })
      ).rejects.toThrow(
        'Conversation already has template "tmpl-a". Switching templates is not supported'
      );
      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('rejects applying a different template even when conversation has user-defined metadata keys', async () => {
      const templateA = makeTemplate('tmpl-a', {
        tmpl_a_key: { input_type: 'TEXT', description: 'Template A key' },
      });
      const templateB = makeTemplate('tmpl-b', {
        tmpl_b_key: { input_type: 'TEXT', description: 'Template B key', default_value: 'b_val' },
      });

      getTemplateMock.mockImplementation((id: string) =>
        id === 'tmpl-a' ? templateA : id === 'tmpl-b' ? templateB : undefined
      );

      mockGetDocumentResponse(
        createConversationDocumentWithTemplate({
          templateId: 'tmpl-a',
          metadata: {
            tmpl_a_key: 'set_by_user',
            user_custom_key: 'stays',
          },
        })
      );

      await expect(
        client.applyTemplate('conversation-1', 'tmpl-b', { source: 'http_api' })
      ).rejects.toThrow(
        'Conversation already has template "tmpl-a". Switching templates is not supported'
      );
      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('on same-template version bump: preserves existing field values, drops removed fields', async () => {
      const templateV2 = makeTemplate(
        'tmpl-a',
        {
          kept_field: { input_type: 'TEXT', description: 'Still in new version' },
          new_field: {
            input_type: 'TEXT',
            description: 'Added in v2',
            default_value: 'new_default',
          },
        },
        2
      );

      // Registry always returns the latest version; existing conversation stores v1's fields.
      getTemplateMock.mockReturnValue(templateV2);
      // The conversation currently stores v1's fields
      mockGetDocumentResponse(
        createConversationDocumentWithTemplate({
          templateId: 'tmpl-a',
          templateVersion: 1,
          metadata: {
            kept_field: 'user_value',
            dropped_field: 'old_value',
          },
        })
      );

      await client.applyTemplate('conversation-1', 'tmpl-a', { source: 'http_api' });

      expect(mockEsClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({
            template_id: 'tmpl-a',
            template_version: 2,
            metadata: expect.objectContaining({
              kept_field: 'user_value', // existing value preserved
              new_field: 'new_default', // new field seeded with default
              // dropped_field: absent (not in new version's field set)
            }),
          }),
        })
      );
      const doc = mockEsClient.index.mock.calls[0][0].document;
      expect(doc.metadata).not.toHaveProperty('dropped_field');
    });

    it('serializes TOGGLE field defaults to strings when applying a template', async () => {
      const template = makeTemplate('tmpl-bool', {
        mfa_enabled: { input_type: 'TOGGLE', description: 'MFA flag', default_value: false },
      });
      getTemplateMock.mockReturnValue(template);
      mockGetDocumentResponse(createConversationDocumentWithTemplate());

      await client.applyTemplate('conversation-1', 'tmpl-bool', { source: 'http_api' });

      expect(mockEsClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({
            metadata: { mfa_enabled: 'false' },
          }),
        })
      );
    });

    it('serializes TEXT_ARRAY field defaults to string arrays when applying a template', async () => {
      const template = makeTemplate('tmpl-arr', {
        tags: { input_type: 'TEXT_ARRAY', description: 'Tags', default_value: ['a', 'b'] },
      });
      getTemplateMock.mockReturnValue(template);
      mockGetDocumentResponse(createConversationDocumentWithTemplate());

      await client.applyTemplate('conversation-1', 'tmpl-arr', { source: 'http_api' });

      expect(mockEsClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({
            metadata: { tags: ['a', 'b'] },
          }),
        })
      );
    });

    it('enforces owner access — throws for conversations owned by another user', async () => {
      getTemplateMock.mockReturnValue(makeTemplate('tmpl-a'));
      mockGetDocumentResponse(
        createConversationDocument({ userId: 'other-user', username: 'other' })
      );

      await expect(
        client.applyTemplate('conversation-1', 'tmpl-a', { source: 'http_api' })
      ).rejects.toMatchObject({
        message: expect.stringContaining('conversation-1'),
      });
    });
  });

  describe('patchMetadata', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      mockEsClient.index.mockResolvedValue({ _seq_no: 2, _primary_term: 1 });
    });

    it('refuses a thread, whose metadata follows its parent', async () => {
      mockGetDocumentResponse(
        createConversationDocument({
          parentConversation: { id: 'parent-1', relation: ConversationParentRelation.thread },
        })
      );

      await expect(
        client.patchMetadata('conversation-1', { severity: 'high' }, { source: 'http_api' })
      ).rejects.toThrow(/is a thread/);
      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('throws when the conversation has no template', async () => {
      mockGetDocumentResponse(createConversationDocumentWithTemplate());

      await expect(
        client.patchMetadata('conversation-1', { severity: 'high' }, { source: 'http_api' })
      ).rejects.toMatchObject({
        message: expect.stringContaining('has no template'),
      });
      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('merges serialized updates into existing metadata', async () => {
      const template = makeTemplate('tmpl-a', {
        severity: { input_type: 'SELECT', description: 'Sev', options: ['low', 'high'] },
        status: {
          input_type: 'SELECT',
          description: 'Status',
          options: ['open', 'closed'],
          default_value: 'open',
        },
        notified: { input_type: 'TOGGLE', description: 'Notified' },
      });
      getTemplateMock.mockReturnValue(template);

      mockGetDocumentResponse(
        createConversationDocumentWithTemplate({
          templateId: 'tmpl-a',
          metadata: { status: 'open' },
        })
      );

      await client.patchMetadata(
        'conversation-1',
        { severity: 'high', notified: true },
        { source: 'http_api' }
      );

      const written = mockEsClient.index.mock.calls[0][0].document;
      expect(written.metadata).toEqual({
        status: 'open', // pre-existing key preserved
        severity: 'high', // new key added
        notified: 'true', // TOGGLE serialized to string
      });
    });

    it('writes with the requested refresh so the change is searchable on return', async () => {
      getTemplateMock.mockReturnValue(
        makeTemplate('tmpl-a', {
          severity: { input_type: 'SELECT', description: 'Sev', options: ['low', 'high'] },
        })
      );
      mockGetDocumentResponse(
        createConversationDocumentWithTemplate({
          templateId: 'tmpl-a',
          metadata: { status: 'open' },
        })
      );

      await client.patchMetadata(
        'conversation-1',
        { severity: 'high' },
        { source: 'http_api', refresh: 'wait_for' }
      );

      expect(mockEsClient.index.mock.calls[0][0]).toEqual(
        expect.objectContaining({ refresh: 'wait_for' })
      );
    });

    describe('access', () => {
      const otherUserDocument = (accessMode: ConversationAccessControlMode): Document => {
        const document = createConversationDocumentWithTemplate({ templateId: 'tmpl-a' });

        return {
          ...document,
          _source: {
            ...document._source,
            user_id: 'other-user-id',
            user_name: 'other-user',
            access_control: { access_mode: accessMode },
          },
        } as Document;
      };

      beforeEach(() => {
        getTemplateMock.mockReturnValue(
          makeTemplate('tmpl-a', {
            severity: { input_type: 'SELECT', description: 'Sev', options: ['low', 'high'] },
          })
        );
      });

      it('lets a non-owner patch metadata on a public conversation by default', async () => {
        mockGetDocumentResponse(otherUserDocument(ConversationAccessControlMode.Public));

        await client.patchMetadata('conversation-1', { severity: 'high' }, { source: 'workflow' });

        expect(mockEsClient.index.mock.calls[0][0].document.metadata).toEqual({
          severity: 'high',
        });
      });

      it('rejects a non-owner on a private conversation', async () => {
        mockGetDocumentResponse(otherUserDocument(ConversationAccessControlMode.Private));

        await expect(
          client.patchMetadata('conversation-1', { severity: 'high' }, { source: 'workflow' })
        ).rejects.toThrow('Conversation conversation-1 not found');

        expect(mockEsClient.index).not.toHaveBeenCalled();
      });

      it('stays owner-only when owner access is requested', async () => {
        mockGetDocumentResponse(otherUserDocument(ConversationAccessControlMode.Public));

        await expect(
          client.patchMetadata(
            'conversation-1',
            { severity: 'high' },
            { access: 'owner', source: 'workflow' }
          )
        ).rejects.toThrow('Conversation conversation-1 not found');

        expect(mockEsClient.index).not.toHaveBeenCalled();
      });
    });

    it('performs the merge inside the OCC closure so concurrent writes are not lost', async () => {
      // Simulate: at OCC read time the doc has an extra key `status` written concurrently.
      const template = makeTemplate('tmpl-a', {
        severity: { input_type: 'SELECT', description: 'Sev', options: ['low', 'high'] },
        status: {
          input_type: 'SELECT',
          description: 'Status',
          options: ['open', 'closed'],
          default_value: 'open',
        },
      });
      getTemplateMock.mockReturnValue(template);

      // The OCC read (inside writeConversation → readModifyWrite) returns a doc that already
      // has `status: 'closed'` written concurrently.
      mockGetDocumentResponse(
        createConversationDocumentWithTemplate({
          templateId: 'tmpl-a',
          metadata: { status: 'closed' },
        })
      );

      await client.patchMetadata('conversation-1', { severity: 'high' }, { source: 'http_api' });

      const written = mockEsClient.index.mock.calls[0][0].document;
      // The concurrently written `status` key must be preserved in the output.
      expect(written.metadata).toEqual({
        status: 'closed',
        severity: 'high',
      });
    });

    it('throws when an update key is not declared in the template', async () => {
      const template = makeTemplate('tmpl-a', {
        severity: { input_type: 'SELECT', description: 'Sev', options: ['low', 'high'] },
      });
      getTemplateMock.mockReturnValue(template);

      mockGetDocumentResponse(createConversationDocumentWithTemplate({ templateId: 'tmpl-a' }));

      await expect(
        client.patchMetadata('conversation-1', { unknown_field: 'value' }, { source: 'http_api' })
      ).rejects.toMatchObject({
        message: expect.stringContaining('unknown_field'),
      });
      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('enforces owner access — throws for conversations owned by another user', async () => {
      getTemplateMock.mockReturnValue(makeTemplate('tmpl-a', { x: { input_type: 'TEXT' } }));
      mockGetDocumentResponse(
        createConversationDocument({ userId: 'other-user', username: 'other' })
      );

      await expect(
        client.patchMetadata('conversation-1', { x: 'value' }, { source: 'http_api' })
      ).rejects.toMatchObject({
        message: expect.stringContaining('conversation-1'),
      });
    });

    it('default (owner) denies a non-owner on a public conversation', async () => {
      getTemplateMock.mockReturnValue(makeTemplate('tmpl-a', { x: { input_type: 'TEXT' } }));
      mockGetDocumentResponse(
        createConversationDocument({
          userId: 'other-user',
          username: 'other',
          accessMode: ConversationAccessControlMode.Public,
        })
      );

      await expect(
        client.patchMetadata('conversation-1', { x: 'value' }, { source: 'http_api' })
      ).rejects.toMatchObject({
        message: expect.stringContaining('conversation-1'),
      });
      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('explicit { access: converse } allows a non-owner on a public conversation', async () => {
      const template = makeTemplate('tmpl-a', { x: { input_type: 'TEXT' } });
      getTemplateMock.mockReturnValue(template);
      // The document must carry a template_id so patchMetadata can resolve the template.
      const doc = createConversationDocumentWithTemplate({
        templateId: 'tmpl-a',
        // Override user and access_mode to simulate a public conversation owned by someone else.
      });
      // Patch the access_control to be Public and userId to be a different user.
      const publicOtherDoc = {
        ...doc,
        _source: {
          ...doc._source,
          user_id: 'other-user',
          user_name: 'other',
          access_control: { access_mode: ConversationAccessControlMode.Public },
        },
      };
      mockGetDocumentResponse(publicOtherDoc as Document);
      mockEsClient.index.mockResolvedValue({ _seq_no: 3, _primary_term: 1 });
      mockGetDocumentResponseOnce(publicOtherDoc as Document);

      const { changedFields } = await client.patchMetadata(
        'conversation-1',
        { x: 'value' },
        { access: 'converse', source: 'http_api' }
      );
      expect(changedFields).toEqual(['x']);
      expect(mockEsClient.index).toHaveBeenCalledTimes(1);
    });

    describe('emitMetadataPatched via event emitter', () => {
      const template = makeTemplate('tmpl-cb', {
        status: {
          input_type: 'SELECT',
          description: 'Status',
          options: ['open', 'closed'],
        },
        severity: { input_type: 'SELECT', description: 'Sev', options: ['low', 'high'] },
      });

      beforeEach(() => {
        getTemplateMock.mockReturnValue(template);
        mockEsClient.index.mockResolvedValue({ _seq_no: 2, _primary_term: 1 });
      });

      const buildEventEmitter = () => ({
        emitMetadataPatched: jest.fn(),
        emitAttachmentEvents: jest.fn(),
        emitConversationUpdated: jest.fn(),
        emitConversationDeleted: jest.fn(),
      });

      it('emits emitMetadataPatched with changed fields after a successful write', async () => {
        const eventEmitter = buildEventEmitter();
        const clientWithCb = createClient({
          space: testSpace,
          logger: loggerMock.create(),
          esClient: mockRawEsClient as unknown as ElasticsearchClient,
          executionClient: mockExecutionClient as unknown as AgentExecutionClient,
          agentRegistry: agentRegistry as unknown as AgentRegistry,
          conversationEvents: mockConversationEvents,
          user: { id: 'user-1', username: 'test-user', isAdmin: false },
          eventEmitter,
        });

        mockGetDocumentResponse(
          createConversationDocumentWithTemplate({
            templateId: template.id,
            metadata: { status: 'open' },
          })
        );

        await clientWithCb.patchMetadata(
          'conversation-1',
          { severity: 'high' },
          { source: 'http_api' }
        );

        expect(eventEmitter.emitMetadataPatched).toHaveBeenCalledWith({
          conversationId: 'conversation-1',
          templateId: template.id,
          parentId: undefined,
          changedFields: ['severity'],
        });
      });

      it('includes parentId when the conversation has a parent_conversation', async () => {
        const eventEmitter = buildEventEmitter();
        const clientWithCb = createClient({
          space: testSpace,
          logger: loggerMock.create(),
          esClient: mockRawEsClient as unknown as ElasticsearchClient,
          executionClient: mockExecutionClient as unknown as AgentExecutionClient,
          agentRegistry: agentRegistry as unknown as AgentRegistry,
          conversationEvents: mockConversationEvents,
          user: { id: 'user-1', username: 'test-user', isAdmin: false },
          eventEmitter,
        });

        const docWithParent = {
          ...createConversationDocumentWithTemplate({
            templateId: template.id,
          }),
        };
        (docWithParent._source as unknown as Record<string, unknown>).parent_conversation = {
          id: 'parent-conv-1',
          relation: 'subagent',
        };

        mockGetDocumentResponse(docWithParent);

        await clientWithCb.patchMetadata(
          'conversation-1',
          { status: 'closed' },
          { source: 'http_api' }
        );

        expect(eventEmitter.emitMetadataPatched).toHaveBeenCalledWith(
          expect.objectContaining({ parentId: 'parent-conv-1' })
        );
      });

      it('emits exactly the pinned metadata updated trigger payload keys', async () => {
        const eventEmitter = buildEventEmitter();
        const clientWithCb = createClient({
          space: testSpace,
          logger: loggerMock.create(),
          esClient: mockRawEsClient as unknown as ElasticsearchClient,
          executionClient: mockExecutionClient as unknown as AgentExecutionClient,
          agentRegistry: agentRegistry as unknown as AgentRegistry,
          conversationEvents: mockConversationEvents,
          user: { id: 'user-1', username: 'test-user', isAdmin: false },
          eventEmitter,
        });

        const docWithParent = {
          ...createConversationDocumentWithTemplate({
            templateId: template.id,
          }),
        };
        (docWithParent._source as unknown as Record<string, unknown>).parent_conversation = {
          id: 'parent-conv-1',
          relation: 'subagent',
        };

        mockGetDocumentResponse(docWithParent);

        await clientWithCb.patchMetadata(
          'conversation-1',
          { status: 'closed' },
          { source: 'http_api' }
        );

        // The bridge forwards this payload as is to the ai.conversation.metadataUpdated
        // workflow trigger, so any new key here would reach customer workflows.
        expect(eventEmitter.emitMetadataPatched).toHaveBeenCalledTimes(1);
        const [[payload]] = eventEmitter.emitMetadataPatched.mock.calls;
        expect(Object.keys(payload).sort()).toEqual([
          'changedFields',
          'conversationId',
          'parentId',
          'templateId',
        ]);
      });

      it('does not emit when all values are identical (no-op suppression)', async () => {
        const eventEmitter = buildEventEmitter();
        const clientWithCb = createClient({
          space: testSpace,
          logger: loggerMock.create(),
          esClient: mockRawEsClient as unknown as ElasticsearchClient,
          executionClient: mockExecutionClient as unknown as AgentExecutionClient,
          agentRegistry: agentRegistry as unknown as AgentRegistry,
          conversationEvents: mockConversationEvents,
          user: { id: 'user-1', username: 'test-user', isAdmin: false },
          eventEmitter,
        });

        mockGetDocumentResponse(
          createConversationDocumentWithTemplate({
            templateId: template.id,
            // status is already 'open' — writing the same value is a no-op
            metadata: { status: 'open' },
          })
        );

        await clientWithCb.patchMetadata(
          'conversation-1',
          { status: 'open' },
          { source: 'http_api' }
        );

        expect(eventEmitter.emitMetadataPatched).not.toHaveBeenCalled();
      });

      it('does not emit when the write fails', async () => {
        const eventEmitter = buildEventEmitter();
        const clientWithCb = createClient({
          space: testSpace,
          logger: loggerMock.create(),
          esClient: mockRawEsClient as unknown as ElasticsearchClient,
          executionClient: mockExecutionClient as unknown as AgentExecutionClient,
          agentRegistry: agentRegistry as unknown as AgentRegistry,
          conversationEvents: mockConversationEvents,
          user: { id: 'user-1', username: 'test-user', isAdmin: false },
          eventEmitter,
        });

        mockGetDocumentResponse(
          createConversationDocumentWithTemplate({ templateId: template.id })
        );
        mockEsClient.index.mockRejectedValue(new Error('disk full'));

        await expect(
          clientWithCb.patchMetadata('conversation-1', { severity: 'high' }, { source: 'http_api' })
        ).rejects.toThrow('disk full');

        expect(eventEmitter.emitMetadataPatched).not.toHaveBeenCalled();
      });

      it('a throwing callback does not fail the write', async () => {
        const logger = loggerMock.create();
        const eventEmitter = {
          ...buildEventEmitter(),
          emitMetadataPatched: jest.fn(() => {
            throw new Error('listener exploded');
          }),
        };
        const clientWithCb = createClient({
          space: testSpace,
          logger,
          esClient: mockRawEsClient as unknown as ElasticsearchClient,
          executionClient: mockExecutionClient as unknown as AgentExecutionClient,
          agentRegistry: agentRegistry as unknown as AgentRegistry,
          conversationEvents: mockConversationEvents,
          user: { id: 'user-1', username: 'test-user', isAdmin: false },
          eventEmitter,
        });

        mockGetDocumentResponse(
          createConversationDocumentWithTemplate({
            templateId: template.id,
            metadata: { status: 'open' },
          })
        );

        await expect(
          clientWithCb.patchMetadata('conversation-1', { severity: 'high' }, { source: 'http_api' })
        ).resolves.toEqual({
          conversation: expect.objectContaining({ id: 'conversation-1' }),
          changedFields: ['severity'],
        });

        expect(eventEmitter.emitMetadataPatched).toHaveBeenCalledTimes(1);
        expect(mockEsClient.index).toHaveBeenCalledTimes(1);
        expect(logger.warn).toHaveBeenCalledWith(
          'Failed to notify metadata patched for conversation "conversation-1": Error: listener exploded'
        );
      });
    });
  });

  describe('fields changed telemetry', () => {
    const template = makeTemplate('tmpl-fields', {
      status: {
        input_type: 'SELECT',
        description: 'Status',
        default_value: 'open',
        options: ['open', 'closed'],
        report_changes: true,
      },
      close_reason: {
        input_type: 'SELECT',
        description: 'Close reason',
        options: ['benign', 'other'],
        report_changes: true,
      },
      severity: { input_type: 'SELECT', description: 'Sev', options: ['low', 'high'] },
    });

    const createClientWithReporter = (
      reportFieldsChange: jest.Mock,
      logger = loggerMock.create()
    ) =>
      createClient({
        space: testSpace,
        logger,
        esClient: mockRawEsClient as unknown as ElasticsearchClient,
        executionClient: mockExecutionClient as unknown as AgentExecutionClient,
        agentRegistry: agentRegistry as unknown as AgentRegistry,
        conversationEvents: mockConversationEvents,
        user: { id: 'user-1', username: 'test-user', isAdmin: false },
        reportFieldsChange,
      });

    beforeEach(() => {
      getTemplateMock.mockReturnValue(template);
      mockEsClient.index.mockResolvedValue({ _seq_no: 2, _primary_term: 1 });
    });

    it('reports a close and its reason as one event once the write has landed', async () => {
      const reportFieldsChange = jest.fn();
      mockGetDocumentResponse(
        createConversationDocumentWithTemplate({
          templateId: template.id,
          metadata: { status: 'open' },
        })
      );

      await createClientWithReporter(reportFieldsChange).patchMetadata(
        'conversation-1',
        { status: 'closed', close_reason: 'benign' },
        { source: 'execution' }
      );

      expect(reportFieldsChange).toHaveBeenCalledTimes(1);
      expect(reportFieldsChange).toHaveBeenCalledWith({
        conversation_id: 'conversation-1',
        template_id: 'tmpl-fields',
        source: 'execution',
        change_kind: 'updated',
        changed_fields: { status: true, close_reason: true },
        changes: [
          { field: 'status', previous_value: 'open', next_value: 'closed' },
          { field: 'close_reason', next_value: 'benign' },
        ],
      });
    });

    it('reports a reopen as a status change only, since the close reason is kept', async () => {
      const reportFieldsChange = jest.fn();
      mockGetDocumentResponse(
        createConversationDocumentWithTemplate({
          templateId: template.id,
          metadata: { status: 'closed', close_reason: 'benign' },
        })
      );

      await createClientWithReporter(reportFieldsChange).patchMetadata(
        'conversation-1',
        { status: 'open' },
        { source: 'http_api' }
      );

      expect(reportFieldsChange).toHaveBeenCalledTimes(1);
      expect(reportFieldsChange).toHaveBeenCalledWith({
        conversation_id: 'conversation-1',
        template_id: 'tmpl-fields',
        source: 'http_api',
        change_kind: 'updated',
        changed_fields: { status: true },
        changes: [{ field: 'status', previous_value: 'closed', next_value: 'open' }],
      });
    });

    it('does not report a change to a field the template does not opt in', async () => {
      const reportFieldsChange = jest.fn();
      mockGetDocumentResponse(
        createConversationDocumentWithTemplate({
          templateId: template.id,
          metadata: { status: 'open' },
        })
      );

      await createClientWithReporter(reportFieldsChange).patchMetadata(
        'conversation-1',
        { severity: 'high' },
        { source: 'workflow' }
      );

      expect(reportFieldsChange).not.toHaveBeenCalled();
    });

    it('does not report when the write fails', async () => {
      const reportFieldsChange = jest.fn();
      mockGetDocumentResponse(
        createConversationDocumentWithTemplate({
          templateId: template.id,
          metadata: { status: 'open' },
        })
      );
      mockEsClient.index.mockRejectedValue(new Error('disk full'));

      await expect(
        createClientWithReporter(reportFieldsChange).patchMetadata(
          'conversation-1',
          { status: 'closed' },
          { source: 'http_api' }
        )
      ).rejects.toThrow('disk full');

      expect(reportFieldsChange).not.toHaveBeenCalled();
    });

    it('a throwing reporter does not fail the write', async () => {
      const logger = loggerMock.create();
      const reportFieldsChange = jest.fn(() => {
        throw new Error('reporter exploded');
      });
      mockGetDocumentResponse(
        createConversationDocumentWithTemplate({
          templateId: template.id,
          metadata: { status: 'open' },
        })
      );

      await expect(
        createClientWithReporter(reportFieldsChange, logger).patchMetadata(
          'conversation-1',
          { status: 'closed' },
          { source: 'http_api' }
        )
      ).resolves.toEqual({
        conversation: expect.objectContaining({ id: 'conversation-1' }),
        changedFields: ['status'],
      });

      expect(mockEsClient.index).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        'Failed to report field changes for conversation "conversation-1": Error: reporter exploded'
      );
    });

    it('reports the values a create seeds, as created', async () => {
      const reportFieldsChange = jest.fn();
      mockEsClient.index.mockResolvedValue({ result: 'created', _seq_no: 0, _primary_term: 1 });
      mockGetReturnsIndexedDocument();

      await createClientWithReporter(reportFieldsChange).create(
        {
          id: 'conversation-1',
          title: 'Conversation 1',
          agent_id: 'agent-1',
          rounds: [],
          template_id: 'tmpl-fields',
        },
        { source: 'server_api' }
      );

      expect(reportFieldsChange).toHaveBeenCalledTimes(1);
      expect(reportFieldsChange).toHaveBeenCalledWith({
        conversation_id: 'conversation-1',
        template_id: 'tmpl-fields',
        source: 'server_api',
        change_kind: 'created',
        changed_fields: { status: true },
        changes: [{ field: 'status', next_value: 'open' }],
      });
    });
  });

  describe('create with template', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      mockEsClient.index.mockResolvedValue({ result: 'created', _seq_no: 0, _primary_term: 1 });
      mockGetReturnsIndexedDocument();
    });

    it('seeds metadata from template fields that have a default value and stamps template_version', async () => {
      const template = makeTemplate(
        'tmpl-seed',
        {
          priority: {
            input_type: 'SELECT',
            description: 'Priority',
            default_value: 'medium',
            options: ['low', 'medium', 'high'],
          },
          no_default_field: { input_type: 'TEXT', description: 'Empty' },
        },
        3
      );
      getTemplateMock.mockReturnValue(template);

      await client.create(
        {
          id: 'conversation-1',
          title: 'Conversation 1',
          agent_id: 'agent-1',
          rounds: [],
          template_id: 'tmpl-seed',
        },
        { source: 'http_api' }
      );

      expect(mockEsClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({
            metadata: { priority: 'medium' }, // only fields with defaults
            template_id: 'tmpl-seed',
            template_version: 3,
          }),
        })
      );
    });

    it('serializes TOGGLE field defaults to strings in metadata on create', async () => {
      const template = makeTemplate('tmpl-bool', {
        mfa_enabled: { input_type: 'TOGGLE', description: 'MFA flag', default_value: false },
        containment_applied: {
          input_type: 'TOGGLE',
          description: 'Containment',
          default_value: true,
        },
        label: { input_type: 'TEXT', description: 'Label', default_value: 'active' },
      });
      getTemplateMock.mockReturnValue(template);

      await client.create(
        {
          id: 'conversation-1',
          title: 'Conversation 1',
          agent_id: 'agent-1',
          rounds: [],
          template_id: 'tmpl-bool',
        },
        { source: 'http_api' }
      );

      expect(mockEsClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({
            // TOGGLE and NUMBER values are serialized to strings for the flattened field mapping.
            metadata: { mfa_enabled: 'false', containment_applied: 'true', label: 'active' },
          }),
        })
      );
    });

    it('serializes TEXT_ARRAY field defaults to string arrays in metadata on create', async () => {
      const template = makeTemplate('tmpl-arr', {
        tags: { input_type: 'TEXT_ARRAY', description: 'Tags', default_value: ['alpha', 'beta'] },
      });
      getTemplateMock.mockReturnValue(template);

      await client.create(
        {
          id: 'conversation-1',
          title: 'Conversation 1',
          agent_id: 'agent-1',
          rounds: [],
          template_id: 'tmpl-arr',
        },
        { source: 'http_api' }
      );

      expect(mockEsClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({
            metadata: { tags: ['alpha', 'beta'] },
          }),
        })
      );
    });

    it('throws a bad-request error when the template id is unknown', async () => {
      getTemplateMock.mockReturnValue(undefined);

      await expect(
        client.create(
          {
            id: 'conversation-1',
            title: 'Conversation 1',
            agent_id: 'agent-1',
            rounds: [],
            template_id: 'non-existent',
          },
          { source: 'http_api' }
        )
      ).rejects.toThrow('Template not found: non-existent');

      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('creates without a template when template_id is not provided', async () => {
      await client.create(
        {
          id: 'conversation-1',
          title: 'Conversation 1',
          agent_id: 'agent-1',
          rounds: [],
        },
        { source: 'http_api' }
      );

      expect(getTemplateMock).not.toHaveBeenCalled();
      expect(mockEsClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.not.objectContaining({ template_id: expect.anything() }),
        })
      );
    });
  });

  describe('access checks', () => {
    const publicConversationOwnedByAnotherUser = () =>
      createConversationDocument({
        userId: 'other-user-id',
        username: 'other-user',
        accessMode: ConversationAccessControlMode.Public,
      });

    it('returns owner permissions with conversations from get', async () => {
      mockGetDocumentResponse(createConversationDocument());

      const result = await client.get('conversation-1');

      expectNoReadBy(result);
      expectOwnerPermissions(result);
    });

    it('returns public participant permissions with conversations from get', async () => {
      mockGetDocumentResponse(publicConversationOwnedByAnotherUser());

      const result = await client.get('conversation-1');

      expectNoReadBy(result);
      expectParticipantPermissions(result);
    });

    it('returns per-conversation permissions from list', async () => {
      mockEsClient.search.mockResolvedValue({
        hits: {
          hits: [
            createConversationDocument({ id: 'owned' }),
            { ...publicConversationOwnedByAnotherUser(), _id: 'participating' },
          ],
        },
      });

      const { results } = await client.list();

      expectNoReadByInList(results);
      expectNoRoundsInList(results);
      expect(results.map(({ permissions }) => permissions)).toEqual([
        { rename: true, delete: true, update_access_control: true, feedback: true },
        { rename: false, delete: false, update_access_control: false, feedback: false },
      ]);
      expect(results.map(({ id }) => id)).toEqual(['owned', 'participating']);
    });

    it('enforces delete denial for public participants', async () => {
      mockGetDocumentResponse(publicConversationOwnedByAnotherUser());

      const result = await client.get('conversation-1');

      expectNoReadBy(result);
      expectParticipantPermissions(result);
      await expect(client.delete('conversation-1')).rejects.toThrow(
        'Conversation conversation-1 not found'
      );
    });

    it('enforces rename denial for public participants', async () => {
      mockGetDocumentResponse(publicConversationOwnedByAnotherUser());

      const result = await client.get('conversation-1');

      expectNoReadBy(result);
      expectParticipantPermissions(result);
      await expect(
        client.update(
          { id: 'conversation-1', title: 'renamed' },
          { access: 'rename', source: 'http_api' }
        )
      ).rejects.toThrow('Conversation conversation-1 not found');
    });
  });

  describe('updateAccessControl', () => {
    const newMember: Omit<ConversationAccessControlEntry, 'added_at'> = {
      type: 'user',
      id: 'user-2',
      role: ConversationAccessControlRole.Member,
    };

    beforeEach(() => {
      mockEsClient.index.mockResolvedValue({ _seq_no: 2, _primary_term: 1 });
      jest.useFakeTimers().setSystemTime(new Date('2026-08-11T10:00:00.000Z'));
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('refuses a thread, whose access control follows its parent', async () => {
      mockGetDocumentResponse(
        createConversationDocument({
          parentConversation: { id: 'parent-1', relation: ConversationParentRelation.thread },
        })
      );

      await expect(
        client.updateAccessControl(
          'conversation-1',
          { access_mode: ConversationAccessControlMode.Private, entries: [newMember] },
          { source: 'http_api' }
        )
      ).rejects.toThrow(/is a thread/);
      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('stamps added_at on new entries and persists the requested mode', async () => {
      mockGetDocumentResponse(createConversationDocument());

      const result = await client.updateAccessControl(
        'conversation-1',
        {
          access_mode: ConversationAccessControlMode.Private,
          entries: [newMember],
        },
        { source: 'http_api' }
      );

      expect(result).toEqual({
        access_mode: ConversationAccessControlMode.Private,
        entries: [{ ...newMember, added_at: '2026-08-11T10:00:00.000Z' }],
      });
      expect(mockEsClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'conversation-1',
          document: expect.objectContaining({ access_control: result }),
        })
      );
    });

    it('rejects entries when publishing the conversation', async () => {
      mockGetDocumentResponse(createConversationDocument());

      await expect(
        client.updateAccessControl(
          'conversation-1',
          {
            access_mode: ConversationAccessControlMode.Public,
            entries: [newMember],
          },
          { source: 'http_api' }
        )
      ).rejects.toThrow('ACL entries are not supported when access_mode is "public"');

      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('allows publishing the conversation with an empty entries list', async () => {
      mockGetDocumentResponse(createConversationDocument());

      const result = await client.updateAccessControl(
        'conversation-1',
        {
          access_mode: ConversationAccessControlMode.Public,
          entries: [],
        },
        { source: 'http_api' }
      );

      expect(result).toEqual({ access_mode: ConversationAccessControlMode.Public, entries: [] });
    });

    it('preserves added_at for members that are already listed', async () => {
      const existing: ConversationAccessControlEntry = {
        ...newMember,
        added_at: '2026-01-01T00:00:00.000Z',
      };
      mockGetDocumentResponse(createConversationDocument({ entries: [existing] }));

      const result = await client.updateAccessControl(
        'conversation-1',
        {
          access_mode: ConversationAccessControlMode.Private,
          entries: [newMember, { ...newMember, id: 'user-3' }],
        },
        { source: 'http_api' }
      );

      expect(result.entries).toEqual([
        existing,
        { type: 'user', id: 'user-3', role: 'member', added_at: '2026-08-11T10:00:00.000Z' },
      ]);
    });

    it('drops an entry naming the owner', async () => {
      mockGetDocumentResponse(createConversationDocument());

      const result = await client.updateAccessControl(
        'conversation-1',
        {
          access_mode: ConversationAccessControlMode.Private,
          entries: [{ ...newMember, id: 'user-1' }, newMember],
        },
        { source: 'http_api' }
      );

      expect(result.entries).toEqual([{ ...newMember, added_at: '2026-08-11T10:00:00.000Z' }]);
    });

    it('persists a service account entry alongside a user with the same id', async () => {
      mockGetDocumentResponse(createConversationDocument());
      const serviceAccount = { ...newMember, type: 'service_account' as const };

      const result = await client.updateAccessControl(
        'conversation-1',
        {
          access_mode: ConversationAccessControlMode.Private,
          entries: [newMember, serviceAccount],
        },
        { source: 'http_api' }
      );

      expect(result.entries).toEqual([
        { ...newMember, added_at: '2026-08-11T10:00:00.000Z' },
        { ...serviceAccount, added_at: '2026-08-11T10:00:00.000Z' },
      ]);
    });

    it('rejects repeated ids with a bad request error', async () => {
      mockGetDocumentResponse(createConversationDocument());

      await expect(
        client.updateAccessControl(
          'conversation-1',
          {
            access_mode: ConversationAccessControlMode.Private,
            entries: [newMember, newMember],
          },
          { source: 'http_api' }
        )
      ).rejects.toThrow('Duplicate ACL entry for user "user-2"');

      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('rejects an invalid role with a bad request error', async () => {
      mockGetDocumentResponse(createConversationDocument());

      await expect(
        client.updateAccessControl(
          'conversation-1',
          {
            access_mode: ConversationAccessControlMode.Private,
            entries: [{ ...newMember, role: 'manager' as ConversationAccessControlRole }],
          },
          { source: 'http_api' }
        )
      ).rejects.toThrow('Unknown ACL role: manager');

      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('rejects more entries than the maximum', async () => {
      mockGetDocumentResponse(createConversationDocument());

      const entries = Array.from(
        { length: CONVERSATION_ACCESS_CONTROL_MAX_ENTRIES + 1 },
        (_, index) => ({ ...newMember, id: `user-${index}` })
      );

      await expect(
        client.updateAccessControl(
          'conversation-1',
          {
            access_mode: ConversationAccessControlMode.Private,
            entries,
          },
          { source: 'http_api' }
        )
      ).rejects.toThrow(`ACL entries exceed maximum of ${CONVERSATION_ACCESS_CONTROL_MAX_ENTRIES}`);

      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('rejects a non-user principal type', async () => {
      mockGetDocumentResponse(createConversationDocument());

      await expect(
        client.updateAccessControl(
          'conversation-1',
          {
            access_mode: ConversationAccessControlMode.Private,
            entries: [
              { ...newMember, type: 'role' } as unknown as Omit<
                ConversationAccessControlEntry,
                'added_at'
              >,
            ],
          },
          { source: 'http_api' }
        )
      ).rejects.toThrow('Each ACL entry requires a type of "user" or "service_account"');

      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('rejects an empty id', async () => {
      mockGetDocumentResponse(createConversationDocument());

      await expect(
        client.updateAccessControl(
          'conversation-1',
          {
            access_mode: ConversationAccessControlMode.Private,
            entries: [{ ...newMember, id: '' }],
          },
          { source: 'http_api' }
        )
      ).rejects.toThrow('Each ACL entry requires a non-empty id');

      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('rejects an id longer than the maximum', async () => {
      mockGetDocumentResponse(createConversationDocument());

      await expect(
        client.updateAccessControl(
          'conversation-1',
          {
            access_mode: ConversationAccessControlMode.Private,
            entries: [
              {
                ...newMember,
                id: 'a'.repeat(CONVERSATION_ACCESS_CONTROL_PRINCIPAL_ID_MAX_LENGTH + 1),
              },
            ],
          },
          { source: 'http_api' }
        )
      ).rejects.toThrow(
        `ACL principal id exceeds maximum length of ${CONVERSATION_ACCESS_CONTROL_PRINCIPAL_ID_MAX_LENGTH}`
      );

      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('masks non-owners as not found, even for members of a public conversation', async () => {
      mockGetDocumentResponse(
        createConversationDocument({
          userId: 'other-user-id',
          username: 'other-user',
          accessMode: ConversationAccessControlMode.Public,
        })
      );

      await expect(
        client.updateAccessControl(
          'conversation-1',
          {
            access_mode: ConversationAccessControlMode.Private,
            entries: [],
          },
          { source: 'http_api' }
        )
      ).rejects.toThrow('Conversation conversation-1 not found');

      expect(mockEsClient.index).not.toHaveBeenCalled();
    });
  });

  describe('addAccessControlEntries', () => {
    beforeEach(() => {
      mockEsClient.index.mockResolvedValue({ _seq_no: 2, _primary_term: 1 });
      jest.useFakeTimers().setSystemTime(new Date('2026-08-11T10:00:00.000Z'));
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('refuses a thread, whose access control follows its parent', async () => {
      mockGetDocumentResponse(
        createConversationDocument({
          parentConversation: { id: 'parent-1', relation: ConversationParentRelation.thread },
        })
      );

      await expect(
        client.addAccessControlEntries(
          'conversation-1',
          [{ type: 'user', id: 'user-2', role: ConversationAccessControlRole.Member }],
          { source: 'http_api' }
        )
      ).rejects.toThrow(/is a thread/);
      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('adds new entries on a private conversation, stamping added_at', async () => {
      mockGetDocumentResponse(
        createConversationDocument({
          accessMode: ConversationAccessControlMode.Private,
          entries: [],
        })
      );

      await client.addAccessControlEntries(
        'conversation-1',
        [{ type: 'user', id: 'user-2', role: ConversationAccessControlRole.Member }],
        { source: 'http_api' }
      );

      expect(mockEsClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({
            access_control: {
              access_mode: ConversationAccessControlMode.Private,
              entries: [
                {
                  type: 'user',
                  id: 'user-2',
                  role: ConversationAccessControlRole.Member,
                  added_at: '2026-08-11T10:00:00.000Z',
                },
              ],
            },
          }),
        })
      );
    });

    it("writes the role from the caller's entry, not a hardcoded Member", async () => {
      mockGetDocumentResponse(
        createConversationDocument({
          accessMode: ConversationAccessControlMode.Private,
          entries: [],
        })
      );

      // Add with the only currently valid role — but the role comes from the caller, not hardcoded
      await client.addAccessControlEntries(
        'conversation-1',
        [{ type: 'user', id: 'user-2', role: ConversationAccessControlRole.Member }],
        { source: 'http_api' }
      );

      const { access_control } = mockEsClient.index.mock.calls[0][0].document;
      expect(access_control.entries[0].role).toBe(ConversationAccessControlRole.Member);
    });

    it('is a no-op for a public conversation — does not index and returns the existing conversation', async () => {
      mockGetDocumentResponse(
        createConversationDocument({
          accessMode: ConversationAccessControlMode.Public,
          entries: [],
        })
      );

      await client.addAccessControlEntries(
        'conversation-1',
        [{ type: 'user', id: 'user-2', role: ConversationAccessControlRole.Member }],
        { source: 'http_api' }
      );

      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('is a no-op when every principal is already a member', async () => {
      const existing: ConversationAccessControlEntry = {
        type: 'user',
        id: 'user-2',
        role: ConversationAccessControlRole.Member,
        added_at: '2025-01-01T00:00:00.000Z',
      };
      mockGetDocumentResponse(createConversationDocument({ entries: [existing] }));

      await client.addAccessControlEntries(
        'conversation-1',
        [{ type: 'user', id: 'user-2', role: ConversationAccessControlRole.Member }],
        { source: 'http_api' }
      );

      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('leaves an existing entry unchanged even when a different role is requested, and skips the write when nothing new remains', async () => {
      const existing: ConversationAccessControlEntry = {
        type: 'user',
        id: 'user-2',
        role: ConversationAccessControlRole.Member,
        added_at: '2025-01-01T00:00:00.000Z',
      };
      mockGetDocumentResponse(createConversationDocument({ entries: [existing] }));

      // Request the same principal again — entry already exists, so skip the write regardless of role
      await client.addAccessControlEntries(
        'conversation-1',
        [{ type: 'user', id: 'user-2', role: ConversationAccessControlRole.Member }],
        { source: 'http_api' }
      );

      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('deduplicates principals within the request — same principal twice becomes one entry', async () => {
      mockGetDocumentResponse(
        createConversationDocument({
          accessMode: ConversationAccessControlMode.Private,
          entries: [],
        })
      );

      await client.addAccessControlEntries(
        'conversation-1',
        [
          { type: 'user', id: 'user-2', role: ConversationAccessControlRole.Member },
          { type: 'user', id: 'user-2', role: ConversationAccessControlRole.Member },
        ],
        { source: 'http_api' }
      );

      const { access_control } = mockEsClient.index.mock.calls[0][0].document;
      expect(access_control.entries).toHaveLength(1);
      expect(access_control.entries[0].id).toBe('user-2');
    });

    it('preserves added_at for principals that are already members when new ones are also given', async () => {
      const existing: ConversationAccessControlEntry = {
        type: 'user',
        id: 'user-2',
        role: ConversationAccessControlRole.Member,
        added_at: '2025-01-01T00:00:00.000Z',
      };
      mockGetDocumentResponse(createConversationDocument({ entries: [existing] }));

      await client.addAccessControlEntries(
        'conversation-1',
        [
          { type: 'user', id: 'user-2', role: ConversationAccessControlRole.Member },
          { type: 'user', id: 'user-3', role: ConversationAccessControlRole.Member },
        ],
        { source: 'http_api' }
      );

      const { access_control } = mockEsClient.index.mock.calls[0][0].document;
      const entry2 = access_control.entries.find(
        (e: ConversationAccessControlEntry) => e.id === 'user-2'
      );
      const entry3 = access_control.entries.find(
        (e: ConversationAccessControlEntry) => e.id === 'user-3'
      );
      // user-2 was already a member — original added_at is kept
      expect(entry2.added_at).toBe('2025-01-01T00:00:00.000Z');
      // user-3 is new — added_at is stamped now
      expect(entry3.added_at).toBe('2026-08-11T10:00:00.000Z');
    });

    it('silently skips the owner entry — adding the owner to entries would be inert', async () => {
      mockGetDocumentResponse(createConversationDocument({ userId: 'user-1', entries: [] }));

      await client.addAccessControlEntries(
        'conversation-1',
        [{ type: 'user', id: 'user-1', role: ConversationAccessControlRole.Member }],
        { source: 'http_api' }
      );

      // no-op because the only entry is the owner
      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('rejects when total entries (existing + new) would exceed CONVERSATION_ACCESS_CONTROL_MAX_ENTRIES', async () => {
      const existing: ConversationAccessControlEntry[] = Array.from(
        { length: CONVERSATION_ACCESS_CONTROL_MAX_ENTRIES },
        (_, i) => ({
          type: 'user',
          id: `existing-user-${i}`,
          role: ConversationAccessControlRole.Member,
          added_at: '2025-01-01T00:00:00.000Z',
        })
      );
      mockGetDocumentResponse(createConversationDocument({ entries: existing }));

      await expect(
        client.addAccessControlEntries(
          'conversation-1',
          [{ type: 'user', id: 'new-user-1', role: ConversationAccessControlRole.Member }],
          { source: 'http_api' }
        )
      ).rejects.toThrow(`ACL entries exceed maximum of ${CONVERSATION_ACCESS_CONTROL_MAX_ENTRIES}`);
      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('masks non-members (converse access) as not found on a private conversation', async () => {
      mockGetDocumentResponse(
        createConversationDocument({
          userId: 'other-user-id',
          username: 'other-user',
          accessMode: ConversationAccessControlMode.Private,
          entries: [],
        })
      );

      await expect(
        client.addAccessControlEntries(
          'conversation-1',
          [{ type: 'user', id: 'user-2', role: ConversationAccessControlRole.Member }],
          { source: 'http_api' }
        )
      ).rejects.toThrow('Conversation conversation-1 not found');
      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('allows a member (non-owner) to add new members using default converse access', async () => {
      const existingMember: ConversationAccessControlEntry = {
        type: 'user',
        id: 'user-1', // this is the test client's user
        role: ConversationAccessControlRole.Member,
        added_at: '2025-01-01T00:00:00.000Z',
      };
      mockGetDocumentResponse(
        createConversationDocument({
          userId: 'owner-user-id',
          username: 'owner-user',
          entries: [existingMember],
        })
      );

      await client.addAccessControlEntries(
        'conversation-1',
        [{ type: 'user', id: 'user-3', role: ConversationAccessControlRole.Member }],
        { source: 'http_api' }
      );

      expect(mockEsClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          document: expect.objectContaining({
            access_control: expect.objectContaining({
              entries: expect.arrayContaining([expect.objectContaining({ id: 'user-3' })]),
            }),
          }),
        })
      );
    });
  });

  describe('removeAccessControlEntries', () => {
    beforeEach(() => {
      mockEsClient.index.mockResolvedValue({ _seq_no: 2, _primary_term: 1 });
      jest.useFakeTimers().setSystemTime(new Date('2026-08-11T10:00:00.000Z'));
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('refuses a thread, whose access control follows its parent', async () => {
      mockGetDocumentResponse(
        createConversationDocument({
          parentConversation: { id: 'parent-1', relation: ConversationParentRelation.thread },
        })
      );

      await expect(
        client.removeAccessControlEntries('conversation-1', [{ type: 'user', id: 'user-2' }], {
          source: 'http_api',
        })
      ).rejects.toThrow(/is a thread/);
      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('removes the given principal and keeps others with their original added_at', async () => {
      const keep: ConversationAccessControlEntry = {
        type: 'user',
        id: 'user-2',
        role: ConversationAccessControlRole.Member,
        added_at: '2025-01-01T00:00:00.000Z',
      };
      const toRemove: ConversationAccessControlEntry = {
        type: 'user',
        id: 'user-3',
        role: ConversationAccessControlRole.Member,
        added_at: '2025-06-01T00:00:00.000Z',
      };
      mockGetDocumentResponse(createConversationDocument({ entries: [keep, toRemove] }));

      await client.removeAccessControlEntries('conversation-1', [{ type: 'user', id: 'user-3' }], {
        source: 'http_api',
      });

      const { access_control } = mockEsClient.index.mock.calls[0][0].document;
      expect(access_control.entries).toHaveLength(1);
      expect(access_control.entries[0].id).toBe('user-2');
      expect(access_control.entries[0].added_at).toBe('2025-01-01T00:00:00.000Z');
    });

    it('is a no-op for a public conversation — does not index', async () => {
      mockGetDocumentResponse(
        createConversationDocument({
          accessMode: ConversationAccessControlMode.Public,
          entries: [],
        })
      );

      await client.removeAccessControlEntries('conversation-1', [{ type: 'user', id: 'user-2' }], {
        source: 'http_api',
      });

      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('is a no-op when none of the requested principals are members', async () => {
      const existing: ConversationAccessControlEntry = {
        type: 'user',
        id: 'user-2',
        role: ConversationAccessControlRole.Member,
        added_at: '2025-01-01T00:00:00.000Z',
      };
      mockGetDocumentResponse(createConversationDocument({ entries: [existing] }));

      await client.removeAccessControlEntries('conversation-1', [{ type: 'user', id: 'user-99' }], {
        source: 'http_api',
      });

      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('ignores the owner principal — owner cannot appear in entries', async () => {
      const member: ConversationAccessControlEntry = {
        type: 'user',
        id: 'user-2',
        role: ConversationAccessControlRole.Member,
        added_at: '2025-01-01T00:00:00.000Z',
      };
      // The document is owned by 'user-1' (default in createConversationDocument)
      mockGetDocumentResponse(createConversationDocument({ userId: 'user-1', entries: [member] }));

      // Trying to remove the owner — no entries match, so it's a no-op
      await client.removeAccessControlEntries('conversation-1', [{ type: 'user', id: 'user-1' }], {
        source: 'http_api',
      });

      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('keeps access_mode as Private when the last entry is removed', async () => {
      const entry: ConversationAccessControlEntry = {
        type: 'user',
        id: 'user-2',
        role: ConversationAccessControlRole.Member,
        added_at: '2025-01-01T00:00:00.000Z',
      };
      mockGetDocumentResponse(createConversationDocument({ entries: [entry] }));

      await client.removeAccessControlEntries('conversation-1', [{ type: 'user', id: 'user-2' }], {
        source: 'http_api',
      });

      const { access_control } = mockEsClient.index.mock.calls[0][0].document;
      expect(access_control.access_mode).toBe(ConversationAccessControlMode.Private);
      expect(access_control.entries).toHaveLength(0);
    });

    it('masks non-members (converse access) as not found on a private conversation', async () => {
      mockGetDocumentResponse(
        createConversationDocument({
          userId: 'other-user-id',
          username: 'other-user',
          accessMode: ConversationAccessControlMode.Private,
          entries: [],
        })
      );

      await expect(
        client.removeAccessControlEntries('conversation-1', [{ type: 'user', id: 'user-2' }], {
          source: 'http_api',
        })
      ).rejects.toThrow('Conversation conversation-1 not found');
      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('allows a member (non-owner) to remove other members using default converse access', async () => {
      const caller: ConversationAccessControlEntry = {
        type: 'user',
        id: 'user-1', // test client's user
        role: ConversationAccessControlRole.Member,
        added_at: '2025-01-01T00:00:00.000Z',
      };
      const target: ConversationAccessControlEntry = {
        type: 'user',
        id: 'user-3',
        role: ConversationAccessControlRole.Member,
        added_at: '2025-01-01T00:00:00.000Z',
      };
      mockGetDocumentResponse(
        createConversationDocument({
          userId: 'owner-user-id',
          username: 'owner-user',
          entries: [caller, target],
        })
      );

      await client.removeAccessControlEntries('conversation-1', [{ type: 'user', id: 'user-3' }], {
        source: 'http_api',
      });

      const { access_control } = mockEsClient.index.mock.calls[0][0].document;
      expect(access_control.entries.map((e: ConversationAccessControlEntry) => e.id)).toEqual([
        'user-1',
      ]);
    });
  });

  describe('admin client', () => {
    let adminClient: ConversationClient;

    const conversationOwnedByAnotherUser = (accessMode: ConversationAccessControlMode) =>
      createConversationDocument({
        userId: 'other-user-id',
        username: 'other-user',
        accessMode,
      });

    beforeEach(() => {
      adminClient = createClient({
        space: testSpace,
        logger: loggerMock.create(),
        esClient: mockRawEsClient as unknown as ElasticsearchClient,
        executionClient: mockExecutionClient as unknown as AgentExecutionClient,
        agentRegistry: agentRegistry as unknown as AgentRegistry,
        conversationEvents: mockConversationEvents,
        user: {
          id: 'admin-user-id',
          username: 'admin-user',
          isAdmin: true,
        },
      });
    });

    it('deletes a public conversation owned by another user', async () => {
      mockGetDocumentResponse(conversationOwnedByAnotherUser(ConversationAccessControlMode.Public));
      mockEsClient.search.mockResolvedValue({ hits: { hits: [] } });
      mockEsClient.delete.mockResolvedValue({ result: 'deleted' });

      await expect(adminClient.delete('conversation-1')).resolves.toBe(true);

      expect(mockEsClient.delete).toHaveBeenCalledWith({ id: 'conversation-1' });
    });

    it('renames a public conversation owned by another user', async () => {
      mockGetDocumentResponse(conversationOwnedByAnotherUser(ConversationAccessControlMode.Public));
      mockEsClient.index.mockResolvedValue({ result: 'updated' });

      const updated = await adminClient.update(
        { id: 'conversation-1', title: 'renamed by admin' },
        { access: 'rename', source: 'http_api' }
      );

      expect(updated.title).toBe('renamed by admin');
    });

    it('cannot rename or delete a private conversation owned by another user', async () => {
      mockGetDocumentResponse(
        conversationOwnedByAnotherUser(ConversationAccessControlMode.Private)
      );

      await expect(adminClient.delete('conversation-1')).rejects.toThrow(
        'Conversation conversation-1 not found'
      );
      await expect(
        adminClient.update(
          { id: 'conversation-1', title: 'renamed by admin' },
          { access: 'rename', source: 'http_api' }
        )
      ).rejects.toThrow('Conversation conversation-1 not found');

      expect(mockEsClient.delete).not.toHaveBeenCalled();
      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('cannot read a private conversation owned by another user', async () => {
      mockGetDocumentResponse(
        conversationOwnedByAnotherUser(ConversationAccessControlMode.Private)
      );

      await expect(adminClient.get('conversation-1')).rejects.toThrow(
        'Conversation conversation-1 not found'
      );
    });

    it('does not gain owner access to a public conversation owned by another user', async () => {
      mockGetDocumentResponse(conversationOwnedByAnotherUser(ConversationAccessControlMode.Public));

      await expect(
        adminClient.update(
          { id: 'conversation-1', title: 'renamed by admin' },
          { source: 'http_api' }
        )
      ).rejects.toThrow('Conversation conversation-1 not found');
    });
  });

  describe('emitAttachmentEvents callback', () => {
    const attachmentAddedEvent = (id: string): TimelineEvent =>
      ({
        id,
        type: TimelineEventType.attachmentAdded,
        created_at: '2026-09-16T10:00:00.000Z',
        actor: { type: EventActorType.system, id: 'system' },
        data: {
          attachment_id: 'att-1',
          attachment_type: 'text',
          current_version: 1,
          render_inline: false,
          source: 'http_api',
        },
      }) as TimelineEvent;

    const userMessageEvent = (id: string): TimelineEvent => ({
      id,
      type: TimelineEventType.userMessage,
      created_at: '2026-09-16T10:00:00.000Z',
      actor: { type: EventActorType.user, id: 'user-1', username: 'test-user' },
      data: { message: 'hello' },
    });

    let emitAttachmentEvents: jest.Mock;
    let clientWithCb: ConversationClient;

    beforeEach(() => {
      emitAttachmentEvents = jest.fn();
      clientWithCb = createClient({
        space: testSpace,
        logger: loggerMock.create(),
        esClient: mockRawEsClient as unknown as ElasticsearchClient,
        executionClient: mockExecutionClient as unknown as AgentExecutionClient,
        agentRegistry: agentRegistry as unknown as AgentRegistry,
        user: { id: 'user-1', username: 'test-user', isAdmin: false },
        conversationEvents: mockConversationEvents,
        eventEmitter: {
          emitMetadataPatched: jest.fn(),
          emitAttachmentEvents,
          emitConversationUpdated: jest.fn(),
          emitConversationDeleted: jest.fn(),
        },
      });
      mockEsClient.index.mockResolvedValue({ _seq_no: 2, _primary_term: 1 });
    });

    it('appendEvents fires with only the attachment events after the write', async () => {
      mockGetDocumentResponse(createConversationDocument({ schemaVersion: 1, events: [] }));
      const added = attachmentAddedEvent('evt-att-1');

      await clientWithCb.appendEvents(
        {
          id: 'conversation-1',
          events: [userMessageEvent('r1::user_message'), added],
        },
        { source: 'http_api' }
      );

      expect(mockEsClient.index).toHaveBeenCalledTimes(1);
      expect(emitAttachmentEvents).toHaveBeenCalledTimes(1);
      expect(emitAttachmentEvents).toHaveBeenCalledWith({
        conversationId: 'conversation-1',
        events: [added],
      });
    });

    it('appendEvents does not publish hidden attachment events', async () => {
      mockGetDocumentResponse(createConversationDocument({ schemaVersion: 1, events: [] }));
      const visible = attachmentAddedEvent('evt-att-1');
      const hidden = {
        ...attachmentAddedEvent('evt-att-2'),
        data: { ...(attachmentAddedEvent('evt-att-2').data as object), hidden: true },
      } as TimelineEvent;

      await clientWithCb.appendEvents(
        { id: 'conversation-1', events: [visible, hidden] },
        { source: 'http_api' }
      );

      expect(emitAttachmentEvents).toHaveBeenCalledWith({
        conversationId: 'conversation-1',
        events: [visible],
      });
    });

    it('appendEvents does not fire for an event id that was already stored (dedup)', async () => {
      const added = attachmentAddedEvent('evt-att-1');
      mockGetDocumentResponse(createConversationDocument({ schemaVersion: 1, events: [added] }));

      await clientWithCb.appendEvents(
        { id: 'conversation-1', events: [added] },
        { source: 'http_api' }
      );

      expect(emitAttachmentEvents).not.toHaveBeenCalled();
    });

    it('appendEvents does not fire when there are no attachment events', async () => {
      mockGetDocumentResponse(createConversationDocument({ schemaVersion: 1, events: [] }));

      await clientWithCb.appendEvents(
        {
          id: 'conversation-1',
          events: [userMessageEvent('r1::user_message')],
        },
        { source: 'http_api' }
      );

      expect(emitAttachmentEvents).not.toHaveBeenCalled();
    });

    it('replaceRoundEvents fires with the attachment events of the new batch', async () => {
      mockGetDocumentResponse(createConversationDocument({ schemaVersion: 1, events: [] }));
      const added = attachmentAddedEvent('evt-att-2');

      await clientWithCb.replaceRoundEvents(
        {
          id: 'conversation-1',
          roundId: 'r1',
          events: [userMessageEvent('r1::user_message'), added],
        },
        { source: 'http_api' }
      );

      expect(emitAttachmentEvents).toHaveBeenCalledWith({
        conversationId: 'conversation-1',
        events: [added],
      });
    });

    it('create fires with the attachment events of the initial batch', async () => {
      mockEsClient.index.mockResolvedValue({ result: 'created', _seq_no: 0, _primary_term: 1 });
      mockGetReturnsIndexedDocument();
      const added = attachmentAddedEvent('evt-att-3');

      await clientWithCb.create(
        {
          id: 'conversation-1',
          title: 'Conversation 1',
          agent_id: 'agent-1',
          rounds: [],
          events: [userMessageEvent('r1::user_message'), added],
        },
        { source: 'http_api' }
      );

      expect(emitAttachmentEvents).toHaveBeenCalledWith({
        conversationId: 'conversation-1',
        events: [added],
      });
    });

    it('update never fires', async () => {
      mockGetDocumentResponse(createConversationDocument({ schemaVersion: 1, events: [] }));

      await clientWithCb.update({ id: 'conversation-1', title: 'renamed' }, { source: 'http_api' });

      expect(emitAttachmentEvents).not.toHaveBeenCalled();
    });

    it('does not fire when the write fails', async () => {
      mockGetDocumentResponse(createConversationDocument({ schemaVersion: 1, events: [] }));
      mockEsClient.index.mockRejectedValue(new Error('disk full'));

      await expect(
        clientWithCb.appendEvents(
          {
            id: 'conversation-1',
            events: [attachmentAddedEvent('evt-att-4')],
          },
          { source: 'http_api' }
        )
      ).rejects.toThrow('disk full');

      expect(emitAttachmentEvents).not.toHaveBeenCalled();
    });

    it('a throwing callback does not fail the write', async () => {
      mockGetDocumentResponse(createConversationDocument({ schemaVersion: 1, events: [] }));
      emitAttachmentEvents.mockImplementation(() => {
        throw new Error('listener exploded');
      });

      await expect(
        clientWithCb.appendEvents(
          {
            id: 'conversation-1',
            events: [attachmentAddedEvent('evt-att-5')],
          },
          { source: 'http_api' }
        )
      ).resolves.toBeDefined();
    });
  });

  describe('emitConversationUpdated', () => {
    const userMessage = (id: string): TimelineEvent => ({
      id,
      type: TimelineEventType.userMessage,
      created_at: '2026-09-29T10:00:00.000Z',
      actor: { type: EventActorType.user, id: 'user-1', username: 'test-user' },
      data: { message: 'hello' },
    });

    const terminated = (id: string, executionId: string): TimelineEvent =>
      ({
        id,
        type: TimelineEventType.executionTerminated,
        created_at: '2026-09-29T10:00:01.000Z',
        actor: { type: EventActorType.agent, id: 'agent-1' },
        execution_id: executionId,
        data: {},
      }) as TimelineEvent;

    let emitConversationUpdated: jest.Mock;
    let clientWithCb: ConversationClient;
    let logger: ReturnType<typeof loggerMock.create>;

    beforeEach(() => {
      emitConversationUpdated = jest.fn();
      logger = loggerMock.create();
      clientWithCb = createClient({
        space: testSpace,
        logger,
        esClient: mockRawEsClient as unknown as ElasticsearchClient,
        executionClient: mockExecutionClient as unknown as AgentExecutionClient,
        agentRegistry: agentRegistry as unknown as AgentRegistry,
        user: { id: 'user-1', username: 'test-user', isAdmin: false },
        conversationEvents: mockConversationEvents,
        eventEmitter: {
          emitMetadataPatched: jest.fn(),
          emitAttachmentEvents: jest.fn(),
          emitConversationUpdated,
          emitConversationDeleted: jest.fn(),
        },
      });
      mockEsClient.index.mockResolvedValue({ _seq_no: 2, _primary_term: 1 });
    });

    const emitted = (): ConversationUpdatedTriggerEvent => {
      expect(emitConversationUpdated).toHaveBeenCalledTimes(1);
      return emitConversationUpdated.mock.calls[0][0];
    };

    it('appendEvents emits the added events with the caller source', async () => {
      mockGetDocumentResponse(createConversationDocument({ schemaVersion: 1, events: [] }));

      await clientWithCb.appendEvents(
        { id: 'conversation-1', events: [userMessage('evt-1')] },
        { source: 'execution' }
      );

      expect(emitted()).toEqual({
        conversationId: 'conversation-1',
        source: 'execution',
        changeKinds: ['events'],
        eventTypes: ['user_message'],
        actorTypes: ['user'],
        attachmentTypes: [],
        attachmentIds: [],
        changedFields: [],
      });
    });

    it('an update without fields emits nothing', async () => {
      mockGetDocumentResponse(createConversationDocument({ schemaVersion: 1, events: [] }));

      await clientWithCb.update(
        { id: 'conversation-1' },
        {
          source: 'execution',
          access: 'converse',
          activeExecution: {
            action: 'acquire',
            executionId: 'e1',
            timelineExecutionId: 'e1::execution',
          },
        }
      );

      expect(mockEsClient.index).toHaveBeenCalledTimes(1);
      expect(emitConversationUpdated).not.toHaveBeenCalled();
    });

    it('an update with fields that sets the active execution still emits', async () => {
      mockGetDocumentResponse(createConversationDocument({ schemaVersion: 1, events: [] }));

      await clientWithCb.update(
        { id: 'conversation-1', title: 'Renamed' },
        {
          source: 'http_api',
          access: 'converse',
          activeExecution: {
            action: 'acquire',
            executionId: 'e1',
            timelineExecutionId: 'e1::execution',
          },
        }
      );

      expect(emitted()).toMatchObject({ conversationId: 'conversation-1', source: 'http_api' });
    });

    it('appendEvents with only already-stored events emits nothing', async () => {
      const stored = userMessage('evt-1');
      mockGetDocumentResponse(createConversationDocument({ schemaVersion: 1, events: [stored] }));

      await clientWithCb.appendEvents(
        { id: 'conversation-1', events: [stored] },
        { source: 'http_api' }
      );

      expect(mockEsClient.index).toHaveBeenCalledTimes(1);
      expect(emitConversationUpdated).not.toHaveBeenCalled();
    });

    it('replaceRoundEvents does not re-report the rewritten user message', async () => {
      mockGetDocumentResponse(
        createConversationDocument({ schemaVersion: 1, events: [userMessage('r1::user_message')] })
      );

      await clientWithCb.replaceRoundEvents(
        {
          id: 'conversation-1',
          roundId: 'r1',
          events: [
            userMessage('r1::user_message'),
            terminated('r1::execution_terminated', 'exec-1'),
          ],
        },
        { source: 'execution' }
      );

      expect(emitted()).toMatchObject({
        source: 'execution',
        changeKinds: ['events'],
        eventTypes: ['execution_terminated'],
        actorTypes: ['agent'],
        executionId: 'exec-1',
      });
    });

    it('replaceRoundEvents keeps a stored agent message as it was received', async () => {
      const agentActor = { type: EventActorType.agent, id: 'child-agent', username: 'child-agent' };
      mockGetDocumentResponse(
        createConversationDocument({
          schemaVersion: 1,
          events: [
            {
              ...userMessage('r1::user_message'),
              type: TimelineEventType.agentMessage,
              actor: agentActor,
            },
          ],
        })
      );

      await clientWithCb.replaceRoundEvents(
        {
          id: 'conversation-1',
          roundId: 'r1',
          events: [
            userMessage('r1::user_message'),
            terminated('r1::execution_terminated', 'exec-1'),
          ],
        },
        { source: 'execution' }
      );

      const written = (mockEsClient.index.mock.calls[0][0] as { document: Document['_source'] })
        .document.events;
      expect(written?.find((event) => event.id === 'r1::user_message')).toMatchObject({
        type: TimelineEventType.agentMessage,
        actor: agentActor,
      });
    });

    it('a write skipped by the terminal guard emits nothing', async () => {
      mockGetDocumentResponse(
        createConversationDocument({
          schemaVersion: 1,
          events: [terminated('r1::execution_terminated', 'exec-1')],
        })
      );

      await clientWithCb.appendEvents(
        {
          id: 'conversation-1',
          events: [userMessage('evt-2')],
          skipIfTerminalExistsFor: 'exec-1',
        },
        { source: 'execution' }
      );

      expect(emitConversationUpdated).not.toHaveBeenCalled();
    });

    it('the first append to a legacy conversation reports only what it adds', async () => {
      mockGetDocumentResponse(
        createConversationDocument({
          rounds: [createRound({ id: 'r1', status: ConversationRoundStatus.completed })],
        })
      );

      await clientWithCb.appendEvents(
        { id: 'conversation-1', events: [userMessage('r2::user_message')] },
        { source: 'execution' }
      );

      expect(emitted()).toMatchObject({ changeKinds: ['events'], eventTypes: ['user_message'] });
    });

    it('diffs against the attempt that was written after an OCC conflict', async () => {
      const concurrent = terminated('r0::execution_terminated', 'exec-0');
      mockGetDocumentResponseOnce(createConversationDocument({ schemaVersion: 1, events: [] }));
      mockGetDocumentResponse(
        createConversationDocument({ schemaVersion: 1, events: [concurrent], seqNo: 2 })
      );
      mockEsClient.index
        .mockRejectedValueOnce(createConflictError())
        .mockResolvedValueOnce({ _seq_no: 3, _primary_term: 1 });

      await clientWithCb.appendEvents(
        { id: 'conversation-1', events: [userMessage('evt-1')] },
        { source: 'execution' }
      );

      expect(mockEsClient.index).toHaveBeenCalledTimes(2);
      expect(emitted()).toMatchObject({ eventTypes: ['user_message'], actorTypes: ['user'] });
      expect(emitted().executionId).toBeUndefined();
    });

    it('update emits title with the caller source, and nothing when the title is unchanged', async () => {
      mockGetDocumentResponse(createConversationDocument({ schemaVersion: 1, events: [] }));

      await clientWithCb.update(
        { id: 'conversation-1', title: 'Renamed' },
        { access: 'rename', source: 'http_api' }
      );
      // The rename's `title_updated` activity is an added event too.
      expect(emitted()).toMatchObject({
        source: 'http_api',
        changeKinds: ['events', 'title'],
        eventTypes: ['title_updated'],
      });

      emitConversationUpdated.mockClear();
      await clientWithCb.update(
        { id: 'conversation-1', title: 'Conversation 1' },
        { source: 'http_api' }
      );
      expect(emitConversationUpdated).not.toHaveBeenCalled();
    });

    it('patchMetadata emits the changed field names, and nothing for an unchanged TOGGLE value', async () => {
      getTemplateMock.mockReturnValue(
        makeTemplate('tmpl-a', {
          severity: { input_type: 'SELECT', description: 'Sev', options: ['low', 'high'] },
          notified: { input_type: 'TOGGLE', description: 'Notified' },
        })
      );
      mockGetDocumentResponse(
        createConversationDocumentWithTemplate({
          templateId: 'tmpl-a',
          metadata: { notified: 'true' },
        })
      );

      await clientWithCb.patchMetadata(
        'conversation-1',
        { severity: 'high' },
        { source: 'workflow' }
      );
      expect(emitted()).toMatchObject({
        templateId: 'tmpl-a',
        source: 'workflow',
        changeKinds: ['events', 'metadata'],
        eventTypes: ['metadata_updated'],
        changedFields: ['severity'],
      });

      emitConversationUpdated.mockClear();
      await clientWithCb.patchMetadata(
        'conversation-1',
        { notified: true },
        { source: 'workflow' }
      );
      expect(emitConversationUpdated).not.toHaveBeenCalled();
    });

    it('applyTemplate emits template and the seeded metadata fields', async () => {
      getTemplateMock.mockReturnValue(
        makeTemplate('tmpl-a', {
          status: {
            input_type: 'SELECT',
            description: 'Status',
            options: ['open', 'closed'],
            default_value: 'open',
          },
        })
      );
      mockGetDocumentResponse(createConversationDocumentWithTemplate());

      await clientWithCb.applyTemplate('conversation-1', 'tmpl-a', { source: 'http_api' });

      expect(emitted()).toMatchObject({
        templateId: 'tmpl-a',
        changeKinds: ['events', 'metadata', 'template'],
        eventTypes: ['metadata_updated'],
        changedFields: ['status'],
      });
    });

    it('updateAccessControl and addAccessControlEntries emit access; a skipped add emits nothing', async () => {
      mockGetDocumentResponse(createConversationDocument());

      await clientWithCb.updateAccessControl(
        'conversation-1',
        { access_mode: ConversationAccessControlMode.Public, entries: [] },
        { source: 'http_api' }
      );
      expect(emitted()).toMatchObject({
        source: 'http_api',
        changeKinds: ['events', 'access'],
        eventTypes: ['visibility_updated'],
      });

      emitConversationUpdated.mockClear();
      await clientWithCb.addAccessControlEntries(
        'conversation-1',
        [{ type: 'user', id: 'user-2', role: ConversationAccessControlRole.Member }],
        { source: 'server_api' }
      );
      expect(emitted()).toMatchObject({
        source: 'server_api',
        changeKinds: ['events', 'access'],
        eventTypes: ['participants_added'],
      });

      emitConversationUpdated.mockClear();
      await clientWithCb.addAccessControlEntries(
        'conversation-1',
        [{ type: 'user', id: 'user-1', role: ConversationAccessControlRole.Member }],
        { source: 'server_api' }
      );
      expect(emitConversationUpdated).not.toHaveBeenCalled();
    });

    it('markRead and setPinned never emit', async () => {
      mockGetDocumentResponse(createConversationDocument({ schemaVersion: 1, events: [] }));

      await clientWithCb.markRead('conversation-1', true);
      await clientWithCb.setPinned('conversation-1', true);

      expect(emitConversationUpdated).not.toHaveBeenCalled();
    });

    it('create emits created, title and the initial events with the caller source', async () => {
      mockEsClient.index.mockResolvedValue({ result: 'created', _seq_no: 0, _primary_term: 1 });
      mockGetReturnsIndexedDocument();

      await clientWithCb.create(
        {
          id: 'conversation-1',
          title: 'New conversation',
          agent_id: 'agent-1',
          rounds: [],
          events: [userMessage('r1::user_message')],
        },
        { source: 'execution' }
      );

      expect(emitted()).toMatchObject({
        conversationId: 'conversation-1',
        source: 'execution',
        changeKinds: ['created', 'events', 'title'],
        eventTypes: ['conversation_created', 'user_message'],
      });
    });

    it('create describes the indexed document, not a concurrent write read back by get', async () => {
      mockEsClient.index.mockResolvedValue({ result: 'created', _seq_no: 0, _primary_term: 1 });
      mockRawEsClient.get.mockImplementation(async () => {
        const { document } = mockEsClient.index.mock.calls[0][0] as {
          document: Document['_source'];
        };
        return {
          _id: 'conversation-1',
          _index: TEST_CONVERSATION_INDEX,
          _source: {
            ...document,
            events: [...(document.events ?? []), terminated('r9::execution_terminated', 'exec-9')],
          },
          _seq_no: 1,
          _primary_term: 1,
          found: true,
        };
      });

      const created = await clientWithCb.create(
        {
          id: 'conversation-1',
          title: 'New conversation',
          agent_id: 'agent-1',
          rounds: [],
          events: [userMessage('r1::user_message')],
        },
        { source: 'http_api' }
      );

      expect(created.events?.map(({ id }) => id)).toContain('r9::execution_terminated');
      const event = emitted();
      expect(event.eventTypes).toEqual(['conversation_created', 'user_message']);
      expect(event.actorTypes).toEqual(['user']);
      expect(event.executionId).toBeUndefined();
    });

    it('does not emit when the write fails', async () => {
      mockGetDocumentResponse(createConversationDocument({ schemaVersion: 1, events: [] }));
      mockEsClient.index.mockRejectedValue(new Error('disk full'));

      await expect(
        clientWithCb.appendEvents(
          { id: 'conversation-1', events: [userMessage('evt-1')] },
          { source: 'execution' }
        )
      ).rejects.toThrow('disk full');

      expect(emitConversationUpdated).not.toHaveBeenCalled();
    });

    it('a throwing listener does not fail the write', async () => {
      mockGetDocumentResponse(createConversationDocument({ schemaVersion: 1, events: [] }));
      emitConversationUpdated.mockImplementation(() => {
        throw new Error('listener exploded');
      });

      await expect(
        clientWithCb.appendEvents(
          { id: 'conversation-1', events: [userMessage('evt-1')] },
          { source: 'execution' }
        )
      ).resolves.toBeDefined();
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('listener exploded'));
    });

    describe('when describing the write throws', () => {
      beforeEach(() => {
        describeConversationWriteMock.mockImplementationOnce(() => {
          throw new Error('malformed event');
        });
      });

      it('an update still resolves, logs a warning and emits nothing', async () => {
        mockGetDocumentResponse(createConversationDocument({ schemaVersion: 1, events: [] }));

        await expect(
          clientWithCb.appendEvents(
            { id: 'conversation-1', events: [userMessage('evt-1')] },
            { source: 'execution' }
          )
        ).resolves.toBeDefined();

        expect(mockEsClient.index).toHaveBeenCalledTimes(1);
        expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('malformed event'));
        expect(emitConversationUpdated).not.toHaveBeenCalled();
      });

      it('create still resolves, logs a warning and emits nothing', async () => {
        mockEsClient.index.mockResolvedValue({ result: 'created', _seq_no: 0, _primary_term: 1 });
        mockGetReturnsIndexedDocument();

        await expect(
          clientWithCb.create(
            {
              id: 'conversation-1',
              title: 'New conversation',
              agent_id: 'agent-1',
              rounds: [],
              events: [userMessage('r1::user_message')],
            },
            { source: 'execution' }
          )
        ).resolves.toBeDefined();

        expect(mockEsClient.index).toHaveBeenCalledTimes(1);
        expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('malformed event'));
        expect(emitConversationUpdated).not.toHaveBeenCalled();
      });
    });
  });

  describe('events persistence', () => {
    beforeEach(() => {
      mockEsClient.index.mockResolvedValue({ _seq_no: 2, _primary_term: 1 });
    });

    it('promotes new conversations to events-native on create (schema_version + events written atomically)', async () => {
      mockGetReturnsIndexedDocument();

      await client.create(
        {
          id: 'conversation-1',
          title: 'Conversation 1',
          agent_id: 'agent-1',
          rounds: [createRound({ id: 'round-1', status: ConversationRoundStatus.completed })],
        },
        { source: 'http_api' }
      );

      const { document: indexed } = mockEsClient.index.mock.calls[0][0] as {
        document: {
          schema_version?: number;
          events?: Array<{ id: string; type: string }>;
          conversation_rounds: Array<{ id: string }>;
        };
      };
      expect(indexed.schema_version).toBe(CONVERSATION_SCHEMA_VERSION);
      // The creation activity leads, then the round-derived projection.
      expect(indexed.events?.map((event) => event.type)[0]).toBe(
        ConversationActivityEventType.conversationCreated
      );
      expect(indexed.events?.slice(1).map((event) => event.id)).toEqual([
        'round-1::user_message',
        'round-1::execution_started',
        'round-1::execution_terminated',
      ]);
      expect(indexed.conversation_rounds).toHaveLength(1);
      expect(mockEsClient.index).toHaveBeenCalledTimes(1);
    });

    it('appends to a legacy conversation by deriving its timeline first, promoting the document', async () => {
      // A pre-events-native document: rounds only, no schema_version, no stored events.
      mockGetDocumentResponse(
        createConversationDocument({
          rounds: [createRound({ id: 'round-1', status: ConversationRoundStatus.completed })],
        })
      );

      await client.appendEvents(
        {
          id: 'conversation-1',
          events: [
            {
              id: '9c2e0f11-0000-4000-8000-000000000001',
              type: TimelineEventType.userMessage,
              created_at: '2026-09-22T10:00:00.000Z',
              actor: { type: EventActorType.user, id: 'user-1', username: 'test-user' },
              data: { message: 'Pool limit is now 200' },
            },
          ],
        },
        { source: 'http_api' }
      );

      const { document: indexed } = mockEsClient.index.mock.calls[0][0] as {
        document: {
          schema_version?: number;
          events?: Array<{ id: string }>;
          conversation_rounds: Array<{ id: string }>;
        };
      };
      // The round's derived events survive, the appended message lands after them, and the
      // document is now events-native.
      expect(indexed.events?.map((event) => event.id)).toEqual([
        'round-1::user_message',
        'round-1::execution_started',
        'round-1::execution_terminated',
        '9c2e0f11-0000-4000-8000-000000000001',
      ]);
      expect(indexed.schema_version).toBe(CONVERSATION_SCHEMA_VERSION);
      expect(indexed.conversation_rounds).toHaveLength(1);
    });

    it('appendEvents writes with the requested refresh, the storage default otherwise', async () => {
      mockGetDocumentResponse(createConversationDocument());
      const append = (eventId: string, refresh?: false) =>
        client.appendEvents(
          {
            id: 'conversation-1',
            events: [
              {
                id: eventId,
                type: TimelineEventType.userMessage,
                created_at: '2026-09-22T10:00:00.000Z',
                actor: { type: EventActorType.user, id: 'user-1', username: 'test-user' },
                data: { message: 'hello' },
              },
            ],
          },
          { source: 'execution', ...(refresh !== undefined ? { refresh } : {}) }
        );

      await append('9c2e0f11-0000-4000-8000-000000000002', false);
      await append('9c2e0f11-0000-4000-8000-000000000003');

      const [[withRefresh], [withDefault]] = mockEsClient.index.mock.calls;
      expect(withRefresh).toEqual(expect.objectContaining({ refresh: false }));
      expect(withDefault).not.toHaveProperty('refresh');
    });

    it('round-trips attachment_refs through the stored events projection', async () => {
      mockGetReturnsIndexedDocument();
      const attachmentRefs = [
        { attachment_id: 'attachment-a', version: 1 },
        { attachment_id: 'attachment-b', version: 2 },
      ];

      const created = await client.create(
        {
          id: 'conversation-1',
          title: 'Conversation 1',
          agent_id: 'agent-1',
          rounds: [
            {
              ...createRound({ id: 'round-1', status: ConversationRoundStatus.completed }),
              input: { message: 'hi', attachment_refs: attachmentRefs },
            },
          ],
        },
        { source: 'http_api' }
      );

      const { document: indexed } = mockEsClient.index.mock.calls[0][0] as {
        document: { events?: Array<{ type: string; data: { attachment_refs?: unknown[] } }> };
      };
      const indexedUserMessage = indexed.events?.find(
        (event) => event.type === TimelineEventType.userMessage
      );
      expect(indexedUserMessage?.data.attachment_refs).toEqual(attachmentRefs);

      const createdUserMessage = created.events?.find(
        (event) => event.type === TimelineEventType.userMessage
      );
      expect(createdUserMessage?.data).toMatchObject({ attachment_refs: attachmentRefs });
      expect(created.rounds[0].input.attachment_refs).toEqual(attachmentRefs);
    });

    // Minimal round-derived timeline events for concurrency tests. The runs are unfinished
    // (no terminal event), matching what step flushes append mid-round.
    const startTimelineEvents = (roundId: string): TimelineEvent[] => [
      {
        id: `${roundId}::user_message`,
        type: TimelineEventType.userMessage,
        created_at: '2025-08-04T07:42:20.789Z',
        actor: { type: EventActorType.user, id: 'user-1', username: 'test-user' },
        data: { message: 'hello' },
      },
      {
        id: `${roundId}::execution_started`,
        type: TimelineEventType.executionStarted,
        created_at: '2025-08-04T07:42:20.789Z',
        actor: { type: EventActorType.agent, id: 'agent-1' },
        execution_id: `${roundId}::execution`,
        trigger_event_id: `${roundId}::user_message`,
        data: { trigger_type: TimelineTriggerType.userMessage },
      },
    ];

    const stepTimelineEvent = (roundId: string, sequence: number): TimelineEvent =>
      ({
        id: `${roundId}::step::${sequence}`,
        type: TimelineEventType.executionStep,
        created_at: '2025-08-04T07:42:20.789Z',
        actor: { type: EventActorType.agent, id: 'agent-1' },
        execution_id: `${roundId}::execution`,
        trigger_event_id: `${roundId}::user_message`,
        data: { step: { type: 'reasoning', reasoning: `step ${sequence}` }, sequence },
      }) as TimelineEvent;

    const completedTimelineEvents = (roundId: string): TimelineEvent[] =>
      roundToEvents(
        createRound({
          id: roundId,
          status: ConversationRoundStatus.completed,
          started_at: '2025-08-04T07:41:00.000Z',
        }),
        { agent_id: 'agent-1', user: { id: 'user-1', username: 'test-user' } }
      );

    it('merges concurrent appendEvents flushes on OCC conflict so no events are lost and none duplicate', async () => {
      const start = startTimelineEvents('round-1');
      const step0 = stepTimelineEvent('round-1', 0);
      const step1 = stepTimelineEvent('round-1', 1);

      // First OCC read: only the start events are stored.
      mockGetDocumentResponseOnce(createConversationDocument({ schemaVersion: 1, events: start }));
      // Retry read: a concurrent flush won the race and landed step::0 in the meantime.
      mockGetDocumentResponse(
        createConversationDocument({ schemaVersion: 1, seqNo: 2, events: [...start, step0] })
      );
      mockEsClient.index.mockRejectedValueOnce(createConflictError());
      mockEsClient.index.mockResolvedValue({ _seq_no: 3, _primary_term: 1 });

      // This flush carries step::0 (already persisted concurrently) and step::1 (new).
      await client.appendEvents(
        { id: 'conversation-1', events: [step0, step1] },
        { source: 'http_api' }
      );

      expect(mockEsClient.index).toHaveBeenCalledTimes(2);
      const { document: indexed } = mockEsClient.index.mock.calls[1][0] as {
        document: { events?: Array<{ id: string }> };
      };
      // The concurrent writer's step::0 is kept exactly once, and step::1 is appended.
      expect(indexed.events?.map((event) => event.id)).toEqual([
        'round-1::user_message',
        'round-1::execution_started',
        'round-1::step::0',
        'round-1::step::1',
      ]);
    });

    describe('skipIfTerminalExistsFor (atomic terminal guard)', () => {
      const terminated = (roundId: string): TimelineEvent =>
        ({
          id: `${roundId}::execution_terminated`,
          type: TimelineEventType.executionTerminated,
          created_at: '2025-08-04T07:42:30.000Z',
          actor: { type: EventActorType.agent, id: 'agent-1' },
          execution_id: `${roundId}::execution`,
          trigger_event_id: `${roundId}::user_message`,
          data: {
            model_usage: { connector_id: 'c', llm_calls: 1, input_tokens: 1, output_tokens: 1 },
            time_to_first_token: 1,
            time_to_last_token: 1,
            outcome: { type: 'responded', response: { message: 'ok' } },
          },
        }) as TimelineEvent;
      const failed = (roundId: string): TimelineEvent =>
        ({
          id: `${roundId}::execution_failed`,
          type: TimelineEventType.executionFailed,
          created_at: '2025-08-04T07:42:31.000Z',
          actor: { type: EventActorType.agent, id: 'agent-1' },
          execution_id: `${roundId}::execution`,
          trigger_event_id: `${roundId}::user_message`,
          data: { time_to_last_token: 1, error: { code: 'internalError', message: 'boom' } },
        }) as TimelineEvent;

      it('replaceRoundEvents skips the write and returns the stored document when a terminal exists for the execution', async () => {
        const stored = [...startTimelineEvents('round-1'), terminated('round-1')];
        mockGetDocumentResponse(createConversationDocument({ schemaVersion: 1, events: stored }));

        const result = await client.replaceRoundEvents(
          {
            id: 'conversation-1',
            roundId: 'round-1',
            events: [...startTimelineEvents('round-1'), failed('round-1')],
            skipIfTerminalExistsFor: 'round-1::execution',
          },
          { source: 'http_api' }
        );

        expect(mockEsClient.index).not.toHaveBeenCalled();
        expect(result.events?.map((event) => event.id)).toEqual(stored.map((event) => event.id));
      });

      it('appendEvents skips the write when a terminal exists for the execution', async () => {
        const stored = [...startTimelineEvents('round-1'), terminated('round-1')];
        mockGetDocumentResponse(createConversationDocument({ schemaVersion: 1, events: stored }));

        const result = await client.appendEvents(
          {
            id: 'conversation-1',
            events: [failed('round-1')],
            skipIfTerminalExistsFor: 'round-1::execution',
          },
          { source: 'http_api' }
        );

        expect(mockEsClient.index).not.toHaveBeenCalled();
        expect(result.events?.map((event) => event.id)).toEqual(stored.map((event) => event.id));
      });

      it('writes when no terminal exists for the execution', async () => {
        mockGetDocumentResponse(
          createConversationDocument({ schemaVersion: 1, events: startTimelineEvents('round-1') })
        );

        await client.appendEvents(
          {
            id: 'conversation-1',
            events: [failed('round-1')],
            skipIfTerminalExistsFor: 'round-1::execution',
          },
          { source: 'http_api' }
        );

        expect(mockEsClient.index).toHaveBeenCalledTimes(1);
        const { document: indexed } = mockEsClient.index.mock.calls[0][0] as {
          document: { events?: Array<{ id: string }> };
        };
        expect(indexed.events?.map((event) => event.id)).toContain('round-1::execution_failed');
      });

      it("another execution's terminal does not block the write", async () => {
        mockGetDocumentResponse(
          createConversationDocument({
            schemaVersion: 1,
            events: [...startTimelineEvents('round-1'), terminated('round-1')],
          })
        );

        await client.appendEvents(
          {
            id: 'conversation-1',
            events: [failed('round-2')],
            skipIfTerminalExistsFor: 'round-2::execution',
          },
          { source: 'http_api' }
        );

        expect(mockEsClient.index).toHaveBeenCalledTimes(1);
      });

      it('does not notify attachment events on a skipped write', async () => {
        const onAttachmentEvents = jest.fn();
        const clientWithCb = createClient({
          space: testSpace,
          logger: loggerMock.create(),
          esClient: mockRawEsClient as unknown as ElasticsearchClient,
          executionClient: mockExecutionClient as unknown as AgentExecutionClient,
          agentRegistry: agentRegistry as unknown as AgentRegistry,
          user: { id: 'user-1', username: 'test-user', isAdmin: false },
          conversationEvents: mockConversationEvents,
          eventEmitter: {
            emitMetadataPatched: jest.fn(),
            emitAttachmentEvents: onAttachmentEvents,
            emitConversationUpdated: jest.fn(),
            emitConversationDeleted: jest.fn(),
          },
        });
        mockGetDocumentResponse(
          createConversationDocument({
            schemaVersion: 1,
            events: [...startTimelineEvents('round-1'), terminated('round-1')],
          })
        );

        await clientWithCb.appendEvents(
          {
            id: 'conversation-1',
            events: [
              {
                id: 'att-evt-1',
                type: TimelineEventType.attachmentAdded,
                created_at: '2025-08-04T07:42:32.000Z',
                actor: { type: EventActorType.user, id: 'user-1' },
                execution_id: 'round-1::execution',
                data: { attachment_id: 'a1', attachment_type: 'text', current_version: 1 },
              } as TimelineEvent,
            ],
            skipIfTerminalExistsFor: 'round-1::execution',
          },
          { source: 'http_api' }
        );

        expect(onAttachmentEvents).not.toHaveBeenCalled();
      });
    });

    it('replaceRoundEvents replaces the round in place, moving interleaved events after it and preserving surrounding history', async () => {
      const earlierEvents = completedTimelineEvents('round-0');
      const earlierAdditiveEvent: ConversationEvent = {
        id: 'note-before-round',
        type: 'example.note',
        created_at: '2025-08-04T07:41:30.000Z',
        actor: { type: EventActorType.user, id: 'user-1' },
        data: { message: 'Before the round' },
      };
      const storedRound1UserMessage = {
        id: 'round-1::user_message',
        type: TimelineEventType.userMessage,
        created_at: '2025-08-04T07:42:00.000Z',
        actor: { type: EventActorType.user, id: 'user-1', username: 'test-user' },
        data: { message: 'raw input' },
      } as TimelineEvent;
      const storedRound1ExecutionStarted = {
        id: 'round-1::execution_started',
        type: TimelineEventType.executionStarted,
        created_at: '2025-08-04T07:42:01.000Z',
        actor: { type: EventActorType.agent, id: 'agent-1' },
        execution_id: 'round-1::execution',
        trigger_event_id: 'round-1::user_message',
        data: { trigger_type: 'user_message' },
      } as TimelineEvent;
      const storedRound1Step0 = stepTimelineEvent('round-1', 0);
      const storedRound1Step1 = stepTimelineEvent('round-1', 1);
      // Stale live-streamed step that is NOT in the canonical projection — must be dropped.
      const staleRound1Step2 = stepTimelineEvent('round-1', 2);
      const additiveEvent: ConversationEvent = {
        id: 'note-during-round',
        type: 'example.note',
        created_at: '2025-08-04T07:42:02.000Z',
        actor: { type: EventActorType.user, id: 'user-1' },
        data: { message: 'During the round' },
      };
      const attachmentEvent: TimelineEvent = {
        id: 'attachment-during-round',
        type: TimelineEventType.attachmentAdded,
        created_at: '2025-08-04T07:42:03.000Z',
        actor: { type: EventActorType.user, id: 'user-1' },
        data: {
          attachment_id: 'att-1',
          attachment_type: 'text',
          current_version: 1,
          render_inline: true,
          source: 'http_api',
        },
      };
      const round2UserMessage = {
        id: 'round-2::user_message',
        type: TimelineEventType.userMessage,
        created_at: '2025-08-04T07:43:00.000Z',
        actor: { type: EventActorType.user, id: 'user-1', username: 'test-user' },
        data: { message: 'round two input' },
      } as TimelineEvent;

      mockGetDocumentResponse(
        createConversationDocument({
          schemaVersion: 1,
          events: [
            ...earlierEvents,
            earlierAdditiveEvent,
            storedRound1UserMessage,
            storedRound1ExecutionStarted,
            storedRound1Step0,
            additiveEvent,
            storedRound1Step1,
            attachmentEvent,
            staleRound1Step2,
            round2UserMessage,
          ],
        })
      );
      mockEsClient.index.mockResolvedValue({ _seq_no: 2, _primary_term: 1 });

      const canonicalUserMessage = {
        ...storedRound1UserMessage,
        data: { message: 'processed input', attachment_refs: [] },
      } as TimelineEvent;
      const canonicalStep0: TimelineEvent = {
        ...storedRound1Step0,
        created_at: 'CANONICAL_TS_0',
      };
      const canonicalStep1: TimelineEvent = {
        ...storedRound1Step1,
        created_at: 'CANONICAL_TS_1',
      };
      const terminated = {
        id: 'round-1::execution_terminated',
        type: TimelineEventType.executionTerminated,
        created_at: '2025-08-04T07:42:10.000Z',
        actor: { type: EventActorType.agent, id: 'agent-1' },
        execution_id: 'round-1::execution',
        trigger_event_id: 'round-1::user_message',
        data: {
          outcome: { type: 'responded', response: { message: 'done' } },
          model_usage: { connector_id: 'c', llm_calls: 1, input_tokens: 1, output_tokens: 1 },
          time_to_first_token: 1,
          time_to_last_token: 2,
        },
      } as TimelineEvent;

      await client.replaceRoundEvents(
        {
          id: 'conversation-1',
          roundId: 'round-1',
          events: [
            canonicalUserMessage,
            storedRound1ExecutionStarted,
            canonicalStep0,
            canonicalStep1,
            terminated,
            attachmentEvent,
          ],
        },
        { source: 'http_api' }
      );

      const { document: indexed } = mockEsClient.index.mock.calls[0][0] as {
        document: {
          events?: Array<{ id: string; created_at?: string; data?: { message?: string } }>;
        };
      };
      // Round-1 stays after earlier history; interleaved events follow its terminal in stored
      // order, without duplicating the attachment event supplied in the replacement batch.
      expect(indexed.events?.map((event) => event.id)).toEqual([
        ...earlierEvents.map((event) => event.id),
        'note-before-round',
        'round-1::user_message',
        'round-1::execution_started',
        'round-1::step::0',
        'round-1::step::1',
        'round-1::execution_terminated',
        'note-during-round',
        'attachment-during-round',
        'round-2::user_message',
      ]);
      expect(indexed.events?.slice(0, earlierEvents.length + 1)).toEqual([
        ...earlierEvents,
        earlierAdditiveEvent,
      ]);
      expect(indexed.events?.slice(-3)).toEqual([
        additiveEvent,
        attachmentEvent,
        round2UserMessage,
      ]);
      const replacedUserMessage = indexed.events?.find(
        (event) => event.id === 'round-1::user_message'
      );
      expect(replacedUserMessage?.data?.message).toBe('processed input');
      const replacedStep0 = indexed.events?.find((event) => event.id === 'round-1::step::0');
      expect(replacedStep0?.created_at).toBe('CANONICAL_TS_0');
    });

    it.each([
      { name: 'empty', stored: [] },
      { name: 'non-empty', stored: completedTimelineEvents('round-0') },
    ])(
      'replaceRoundEvents appends to the $name timeline when the round has no stored events',
      async ({ stored }) => {
        mockGetDocumentResponse(createConversationDocument({ schemaVersion: 1, events: stored }));
        const events = completedTimelineEvents('round-1');

        const result = await client.replaceRoundEvents(
          {
            id: 'conversation-1',
            roundId: 'round-1',
            events,
          },
          { source: 'http_api' }
        );

        const { document: indexed } = mockEsClient.index.mock.calls[0][0] as {
          document: Document['_source'];
        };
        expect(indexed.events).toEqual([...stored, ...events]);
        expect(result.events).toEqual(indexed.events);
      }
    );

    it('replaceRoundEvents preserves a concurrent external append after the execution on OCC retry', async () => {
      const earlierEvents = completedTimelineEvents('round-0');
      const stored = [...earlierEvents, ...startTimelineEvents('round-1')];
      const concurrentEvent: ConversationEvent = {
        id: 'concurrent-note',
        type: 'example.note',
        created_at: '2025-08-04T07:42:25.000Z',
        actor: { type: EventActorType.user, id: 'user-1' },
        data: { message: 'Added during the write' },
      };
      mockGetDocumentResponseOnce(createConversationDocument({ schemaVersion: 1, events: stored }));
      mockGetDocumentResponse(
        createConversationDocument({
          schemaVersion: 1,
          seqNo: 2,
          events: [...stored, concurrentEvent],
        })
      );
      mockEsClient.index.mockRejectedValueOnce(createConflictError());
      mockEsClient.index.mockResolvedValue({ _seq_no: 3, _primary_term: 1 });
      const events = completedTimelineEvents('round-1');

      const result = await client.replaceRoundEvents(
        {
          id: 'conversation-1',
          roundId: 'round-1',
          events,
        },
        { source: 'http_api' }
      );

      expect(mockEsClient.index).toHaveBeenCalledTimes(2);
      const { document: indexed } = mockEsClient.index.mock.calls[1][0] as {
        document: Document['_source'];
      };
      expect(indexed.events).toEqual([...earlierEvents, ...events, concurrentEvent]);
      expect(result.events).toEqual(indexed.events);
    });

    it('appendEvents bumps updated_at', async () => {
      mockGetDocumentResponse(
        createConversationDocument({
          schemaVersion: CONVERSATION_SCHEMA_VERSION,
          events: completedTimelineEvents('round-1'),
        })
      );

      await client.appendEvents(
        {
          id: 'conversation-1',
          events: [
            {
              id: '9c2e0f11-0000-4000-8000-000000000001',
              type: TimelineEventType.userMessage,
              created_at: '2026-09-22T10:00:00.000Z',
              actor: { type: EventActorType.user, id: 'user-1', username: 'test-user' },
              data: { message: 'Pool limit is now 200' },
            },
          ],
        },
        { source: 'http_api' }
      );

      const { document } = mockEsClient.index.mock.calls[0][0];
      expectUpdatedAtBumped(document);
    });

    it('replaceRoundEvents bumps updated_at', async () => {
      mockGetDocumentResponse(
        createConversationDocument({
          schemaVersion: CONVERSATION_SCHEMA_VERSION,
          events: startTimelineEvents('round-1'),
        })
      );

      await client.replaceRoundEvents(
        { id: 'conversation-1', roundId: 'round-1', events: completedTimelineEvents('round-1') },
        { source: 'http_api' }
      );

      const { document } = mockEsClient.index.mock.calls[0][0];
      expectUpdatedAtBumped(document);
    });

    it('leaves legacy conversations rounds-only on an update that records no activity (no events / no schema_version written)', async () => {
      mockGetDocumentResponse(
        createConversationDocument({
          rounds: [createRound({ id: 'round-1', status: ConversationRoundStatus.completed })],
        })
      );

      await client.update(
        { id: 'conversation-1', attachments: [] },
        { access: 'owner', source: 'http_api' }
      );

      const { document: indexed } = mockEsClient.index.mock.calls[0][0] as {
        document: {
          schema_version?: number;
          events?: unknown[];
        };
      };
      expect(indexed.schema_version).toBeUndefined();
      expect(indexed.events).toBeUndefined();
    });

    it('keeps events-native docs events-native on update (keeps schema_version, preserves stored events and appends the activity)', async () => {
      const existingRound = createRound({
        id: 'round-1',
        status: ConversationRoundStatus.completed,
      });
      const storedEvents: TimelineEvent[] = [
        {
          id: 'round-1::user_message',
          type: TimelineEventType.userMessage,
          created_at: existingRound.started_at,
          actor: { type: EventActorType.user, id: 'user-1', username: 'test-user' },
          data: existingRound.input,
        },
      ];
      mockGetDocumentResponse(
        createConversationDocument({
          schemaVersion: 1,
          rounds: [existingRound],
          events: storedEvents,
        })
      );

      await client.update(
        { id: 'conversation-1', title: 'Renamed' },
        { access: 'rename', source: 'http_api' }
      );

      const { document: indexed } = mockEsClient.index.mock.calls[0][0] as {
        document: {
          schema_version?: number;
          events?: Array<{ id: string; type: string }>;
        };
      };
      expect(indexed.schema_version).toBe(CONVERSATION_SCHEMA_VERSION);
      expect(indexed.events).toEqual([
        ...storedEvents,
        expect.objectContaining({ type: ConversationActivityEventType.titleUpdated }),
      ]);
    });
  });

  describe('addCustomEvents', () => {
    const mockEventType = {
      type: 'text_note',
      payloadSchema: z.object({
        title: z.string().min(1).max(256).optional(),
        text: z.string().min(1).max(1000),
      }),
    };
    beforeEach(() => {
      (mockConversationEvents.getDefinition as jest.Mock).mockReturnValue(mockEventType);
    });

    it('calls appendEvents with access converse and returns materialized events', async () => {
      mockGetDocumentResponse(createConversationDocument({ schemaVersion: 1, events: [] }));
      mockEsClient.index.mockResolvedValue({ _seq_no: 2, _primary_term: 1 });

      const result = await client.addCustomEvents(
        {
          id: 'conversation-1',
          events: [{ type: 'text_note', data: { text: 'hello' } }],
        },
        { source: 'http_api' }
      );

      expect(result).toHaveLength(1);
      expect(result[0].type).toBe('text_note');
      expect(result[0].actor.type).toBe(EventActorType.user);
      expect(result[0].actor.id).toBe('user-1');
      expect(result[0].actor.username).toBe('test-user');
      expect(result[0].actor).not.toHaveProperty('principal_type');
    });

    it('attributes events a service account adds to a public conversation to it', async () => {
      const serviceAccountClient = createClient({
        space: testSpace,
        logger: loggerMock.create(),
        esClient: mockRawEsClient as unknown as ElasticsearchClient,
        executionClient: mockExecutionClient as unknown as AgentExecutionClient,
        agentRegistry: agentRegistry as unknown as AgentRegistry,
        conversationEvents: mockConversationEvents,
        user: {
          id: 'service_account:kibana/automation',
          username: 'kibana/automation',
          type: 'service_account',
          isAdmin: false,
        },
      });
      mockGetDocumentResponse(
        createConversationDocument({
          schemaVersion: 1,
          events: [],
          accessMode: ConversationAccessControlMode.Public,
        })
      );
      mockEsClient.index.mockResolvedValue({ _seq_no: 2, _primary_term: 1 });

      const result = await serviceAccountClient.addCustomEvents(
        { id: 'conversation-1', events: [{ type: 'text_note', data: { text: 'hello' } }] },
        { source: 'http_api' }
      );

      expect(result[0].actor).toEqual({
        type: EventActorType.user,
        id: 'service_account:kibana/automation',
        username: 'kibana/automation',
        principal_type: 'service_account',
      });
    });
  });

  describe('onConversationCreated', () => {
    beforeEach(() => {
      mockEsClient.index.mockResolvedValue({ result: 'created', _seq_no: 0, _primary_term: 1 });
      mockGetDocumentResponse(createConversationDocument());
    });

    it('reports a created conversation to the listener', async () => {
      const onConversationCreated = jest.fn();
      const notifyingClient = createClient({
        space: testSpace,
        logger: loggerMock.create(),
        esClient: mockRawEsClient as unknown as ElasticsearchClient,
        executionClient: mockExecutionClient as unknown as AgentExecutionClient,
        agentRegistry: agentRegistry as unknown as AgentRegistry,
        conversationEvents: mockConversationEvents,
        user: { id: 'user-1', username: 'test-user', isAdmin: false },
        onConversationCreated,
      });

      await notifyingClient.create(
        {
          id: 'conversation-1',
          agent_id: 'agent-1',
          title: 'T',
          rounds: [],
        },
        { source: 'http_api' }
      );

      expect(onConversationCreated).toHaveBeenCalledWith({
        conversationId: 'conversation-1',
        agentId: 'agent-1',
      });
    });

    it('does not fail the write when the listener throws', async () => {
      const onConversationCreated = jest.fn(() => {
        throw new Error('audit unavailable');
      });
      const notifyingClient = createClient({
        space: testSpace,
        logger: loggerMock.create(),
        esClient: mockRawEsClient as unknown as ElasticsearchClient,
        executionClient: mockExecutionClient as unknown as AgentExecutionClient,
        agentRegistry: agentRegistry as unknown as AgentRegistry,
        conversationEvents: mockConversationEvents,
        user: { id: 'user-1', username: 'test-user', isAdmin: false },
        onConversationCreated,
      });

      await expect(
        notifyingClient.create(
          {
            id: 'conversation-1',
            agent_id: 'agent-1',
            title: 'T',
            rounds: [],
          },
          { source: 'http_api' }
        )
      ).resolves.toBeDefined();
    });
  });

  describe('activity events', () => {
    const userActor = { type: EventActorType.user, id: 'user-1', username: 'test-user' };
    const agentActorFor = (agentId: string) => ({ type: EventActorType.agent, id: agentId });

    const indexedDocument = (call = 0) =>
      (mockEsClient.index.mock.calls[call][0] as { document: Document['_source'] }).document!;
    const indexedEvents = (call = 0) => (indexedDocument(call).events ?? []) as ConversationEvent[];
    const activityOf = (events: ConversationEvent[]) =>
      events.filter((event) =>
        (Object.values(ConversationActivityEventType) as string[]).includes(event.type)
      );

    const userMessage = (id: string, createdAt: string): TimelineEvent => ({
      id,
      type: TimelineEventType.userMessage,
      created_at: createdAt,
      actor: userActor,
      data: { message: 'hello' },
    });

    const terminated = (roundId: string, createdAt: string): TimelineEvent => ({
      id: `${roundId}::execution_terminated`,
      type: TimelineEventType.executionTerminated,
      created_at: createdAt,
      actor: agentActorFor('agent-1'),
      execution_id: `${roundId}::execution`,
      trigger_event_id: `${roundId}::user_message`,
      data: {
        model_usage: { connector_id: 'c1', llm_calls: 1, input_tokens: 1, output_tokens: 1 },
        time_to_first_token: 1,
        time_to_last_token: 2,
        outcome: { type: 'responded', response: { message: 'hi' } },
      },
    });

    const eventsNativeDocument = (
      overrides: Parameters<typeof createConversationDocument>[0] = {}
    ) => createConversationDocument({ schemaVersion: 1, events: [], ...overrides });

    beforeEach(() => {
      mockEsClient.index.mockResolvedValue({ _seq_no: 2, _primary_term: 1 });
    });

    describe('conversation_created', () => {
      beforeEach(() => {
        mockEsClient.index.mockResolvedValue({ result: 'created', _seq_no: 0, _primary_term: 1 });
        mockGetReturnsIndexedDocument();
      });

      it('leads the stored timeline, attributed to the creating user', async () => {
        await client.create(
          {
            id: 'conversation-1',
            title: 'Conversation 1',
            agent_id: 'agent-1',
            rounds: [],
          },
          { source: 'http_api' }
        );

        const [created, ...rest] = indexedEvents();
        expect(rest).toEqual([]);
        expect(created).toEqual({
          id: expect.any(String),
          type: ConversationActivityEventType.conversationCreated,
          created_at: expect.any(String),
          actor: userActor,
          data: { agent_id: 'agent-1', access_mode: ConversationAccessControlMode.Private },
        });
        expect(created.created_at).toBe(indexedDocument().created_at);
      });

      it('is followed by participants_added for members granted at creation', async () => {
        const participants = [
          { type: 'user' as const, id: 'user-2', role: ConversationAccessControlRole.Member },
          {
            type: 'service_account' as const,
            id: 'automation',
            role: ConversationAccessControlRole.Member,
          },
        ];

        await client.create(
          {
            id: 'conversation-1',
            title: 'Conversation 1',
            agent_id: 'agent-1',
            rounds: [],
            access_control: {
              access_mode: ConversationAccessControlMode.Private,
              entries: participants.map((participant) => ({
                ...participant,
                added_at: '2020-01-01T00:00:00.000Z',
              })),
            },
          },
          { source: 'http_api' }
        );

        const [created, added, ...rest] = indexedEvents();
        expect(rest).toEqual([]);
        expect(created.type).toBe(ConversationActivityEventType.conversationCreated);
        expect(added).toEqual({
          id: expect.any(String),
          type: ConversationActivityEventType.participantsAdded,
          created_at: created.created_at,
          actor: userActor,
          data: { participants },
        });
      });

      it('precedes caller-supplied events and is never stamped after them', async () => {
        const receivedAt = '2020-01-01T00:00:00.000Z';
        await client.create(
          {
            id: 'conversation-1',
            title: 'Conversation 1',
            agent_id: 'agent-1',
            rounds: [],
            events: [userMessage('round-1::user_message', receivedAt)],
          },
          { source: 'http_api' }
        );

        const events = indexedEvents();
        expect(events.map((event) => event.type)).toEqual([
          ConversationActivityEventType.conversationCreated,
          TimelineEventType.userMessage,
        ]);
        expect(events[0].created_at).toBe(receivedAt);
        // The document is created at the same instant, so the event never predates it.
        expect(indexedDocument().created_at).toBe(receivedAt);
      });

      it('records the initial access mode, the template and the parent conversation', async () => {
        getTemplateMock.mockReturnValue(makeTemplate('tmpl-a', {}, 3));

        await client.create(
          {
            id: 'conversation-1',
            title: 'Conversation 1',
            agent_id: 'agent-1',
            rounds: [],
            template_id: 'tmpl-a',
            access_control: { access_mode: ConversationAccessControlMode.Public, entries: [] },
            parent_conversation: { id: 'parent-1', relation: ConversationParentRelation.subagent },
          },
          { source: 'http_api' }
        );

        expect(indexedEvents()[0].data).toEqual({
          agent_id: 'agent-1',
          access_mode: ConversationAccessControlMode.Public,
          template_id: 'tmpl-a',
          parent_conversation_id: 'parent-1',
        });
      });

      it('defaults the actor to the overriding owner of a sub-agent child', async () => {
        // The read-after-write runs as `user-1`, who does not own the child; only the indexed
        // document matters here.
        await client
          .create(
            {
              id: 'conversation-1',
              title: 'Conversation 1',
              agent_id: 'agent-1',
              rounds: [],
              user: { id: 'owner-9', username: 'owner' },
            },
            { source: 'http_api' }
          )
          .catch(() => undefined);

        expect(indexedEvents()[0].actor).toEqual({
          type: EventActorType.user,
          id: 'owner-9',
          username: 'owner',
        });
      });

      it('attributes the creation to the parent execution when the caller says so', async () => {
        await client
          .create(
            {
              id: 'conversation-1',
              title: 'Conversation 1',
              agent_id: 'agent-1',
              rounds: [],
              user: { id: 'owner-9', username: 'owner' },
              parent_conversation: {
                id: 'parent-1',
                relation: ConversationParentRelation.subagent,
              },
            },
            {
              source: 'execution',
              activity: {
                actor: agentActorFor('parent-agent'),
                execution_id: 'parent-round::execution',
              },
            }
          )
          .catch(() => undefined);

        expect(indexedEvents()[0]).toMatchObject({
          type: ConversationActivityEventType.conversationCreated,
          actor: agentActorFor('parent-agent'),
          execution_id: 'parent-round::execution',
          data: { agent_id: 'agent-1', parent_conversation_id: 'parent-1' },
        });
      });

      it('types a service account actor like the other user-written events', async () => {
        const serviceAccountClient = createClient({
          space: testSpace,
          logger: loggerMock.create(),
          esClient: mockRawEsClient as unknown as ElasticsearchClient,
          executionClient: mockExecutionClient as unknown as AgentExecutionClient,
          agentRegistry: agentRegistry as unknown as AgentRegistry,
          conversationEvents: mockConversationEvents,
          user: {
            id: 'service_account:kibana/automation',
            username: 'kibana/automation',
            type: 'service_account',
            isAdmin: false,
          },
        });

        await serviceAccountClient.create(
          {
            id: 'conversation-1',
            title: 'Conversation 1',
            agent_id: 'agent-1',
            rounds: [],
          },
          { source: 'http_api' }
        );

        expect(indexedEvents()[0].actor).toEqual({
          type: EventActorType.user,
          id: 'service_account:kibana/automation',
          username: 'kibana/automation',
          principal_type: 'service_account',
        });
      });
    });

    describe('title_updated on update', () => {
      it('appends the rename after the stored events without touching read state', async () => {
        const stored = [userMessage('round-1::user_message', '2026-01-01T00:00:00.000Z')];
        mockGetDocumentResponse(eventsNativeDocument({ events: stored }));

        await client.update(
          { id: 'conversation-1', title: 'Renamed' },
          { access: 'rename', source: 'http_api' }
        );

        const document = indexedDocument();
        expect(document.events).toEqual([
          ...stored,
          {
            id: expect.any(String),
            type: ConversationActivityEventType.titleUpdated,
            created_at: expect.any(String),
            actor: userActor,
            data: { previous_title: 'Conversation 1', title: 'Renamed' },
          },
        ]);
        expect(document.read_by).toEqual([{ userId: 'unrelated-reader-id' }]);
        expect(document.schema_version).toBe(CONVERSATION_SCHEMA_VERSION);
      });

      it('records nothing when the title is unchanged', async () => {
        mockGetDocumentResponse(eventsNativeDocument());

        await client.update(
          { id: 'conversation-1', title: 'Conversation 1' },
          { access: 'rename', source: 'http_api' }
        );

        expect(indexedEvents()).toEqual([]);
      });

      it('promotes a legacy document, deriving its timeline ahead of the activity', async () => {
        mockGetDocumentResponse(
          createConversationDocument({
            rounds: [createRound({ id: 'round-1', status: ConversationRoundStatus.completed })],
          })
        );

        await client.update(
          { id: 'conversation-1', title: 'Renamed' },
          { access: 'rename', source: 'http_api' }
        );

        const document = indexedDocument();
        expect(document.schema_version).toBe(CONVERSATION_SCHEMA_VERSION);
        expect(document.events?.map((event) => event.id.split('::')[0])).toEqual([
          'round-1',
          'round-1',
          'round-1',
          expect.any(String),
        ]);
        expect(document.events?.at(-1)?.type).toBe(ConversationActivityEventType.titleUpdated);
      });

      it('honours the caller-supplied actor and execution id', async () => {
        mockGetDocumentResponse(eventsNativeDocument());

        await client.update(
          { id: 'conversation-1', title: 'Renamed' },
          {
            access: 'owner',
            source: 'http_api',
            activity: { actor: agentActorFor('agent-7'), execution_id: 'round-1::execution' },
          }
        );

        expect(indexedEvents()[0]).toMatchObject({
          actor: agentActorFor('agent-7'),
          execution_id: 'round-1::execution',
        });
      });
    });

    describe('metadata_updated on update', () => {
      it('lists added, changed and removed keys', async () => {
        mockGetDocumentResponse(
          createConversationDocumentWithTemplate({
            templateId: 'tmpl-a',
            templateVersion: 2,
            metadata: { same: 'a', changed: 'b', removed: 'c' },
          })
        );

        await client.update(
          { id: 'conversation-1', metadata: { same: 'a', changed: 'B', added: 'd' } },
          { access: 'owner', source: 'http_api' }
        );

        const [event] = activityOf(indexedEvents());
        expect(event.type).toBe(ConversationActivityEventType.metadataUpdated);
        expect(event.data).toEqual({
          changed_fields: expect.arrayContaining(['changed', 'removed', 'added']),
          template_id: 'tmpl-a',
          template_version: 2,
        });
        expect((event.data as { changed_fields: string[] }).changed_fields).toHaveLength(3);
      });

      it('records nothing for an attachments-only update', async () => {
        mockGetDocumentResponse(eventsNativeDocument());

        await client.update(
          { id: 'conversation-1', attachments: [] },
          { access: 'owner', source: 'http_api' }
        );

        expect(indexedEvents()).toEqual([]);
      });
    });

    describe('access control activity', () => {
      const member = (id: string) => ({
        type: 'user' as const,
        id,
        role: ConversationAccessControlRole.Member,
      });
      const listed = (id: string) => ({ ...member(id), added_at: '2026-01-01T00:00:00.000Z' });

      it('records participants_added for new members only', async () => {
        mockGetDocumentResponse(eventsNativeDocument({ entries: [listed('user-2')] }));

        await client.updateAccessControl(
          'conversation-1',
          {
            access_mode: ConversationAccessControlMode.Private,
            entries: [member('user-2'), member('user-3')],
          },
          { source: 'http_api' }
        );

        const events = indexedEvents();
        expect(events.map((event) => event.type)).toEqual([
          ConversationActivityEventType.participantsAdded,
        ]);
        expect(events[0].data).toEqual({ participants: [member('user-3')] });
        expect(events[0].actor).toEqual(userActor);
      });

      it('records participants_removed', async () => {
        mockGetDocumentResponse(
          eventsNativeDocument({ entries: [listed('user-2'), listed('user-3')] })
        );

        await client.updateAccessControl(
          'conversation-1',
          {
            access_mode: ConversationAccessControlMode.Private,
            entries: [member('user-3')],
          },
          { source: 'http_api' }
        );

        const events = indexedEvents();
        expect(events.map((event) => event.type)).toEqual([
          ConversationActivityEventType.participantsRemoved,
        ]);
        expect(events[0].data).toEqual({ participants: [member('user-2')] });
      });

      it('records visibility_updated, then the members dropped by publishing', async () => {
        mockGetDocumentResponse(eventsNativeDocument({ entries: [listed('user-2')] }));

        await client.updateAccessControl(
          'conversation-1',
          {
            access_mode: ConversationAccessControlMode.Public,
            entries: [],
          },
          { source: 'http_api' }
        );

        const events = indexedEvents();
        expect(events.map((event) => event.type)).toEqual([
          ConversationActivityEventType.visibilityUpdated,
          ConversationActivityEventType.participantsRemoved,
        ]);
        expect(events[0].data).toEqual({
          previous_access_mode: ConversationAccessControlMode.Private,
          access_mode: ConversationAccessControlMode.Public,
        });
      });

      it('records nothing for an identical request or an inert owner entry', async () => {
        mockGetDocumentResponse(eventsNativeDocument({ entries: [listed('user-2')] }));

        await client.updateAccessControl(
          'conversation-1',
          {
            access_mode: ConversationAccessControlMode.Private,
            entries: [member('user-2'), member('user-1')],
          },
          { source: 'http_api' }
        );

        expect(indexedEvents()).toEqual([]);
      });

      it('addAccessControlEntries records only the members it actually added', async () => {
        mockGetDocumentResponse(eventsNativeDocument({ entries: [listed('user-2')] }));

        await client.addAccessControlEntries(
          'conversation-1',
          [member('user-2'), member('user-3')],
          {
            source: 'http_api',
            activity: { actor: agentActorFor('agent-1'), execution_id: 'round-1::execution' },
          }
        );

        const events = indexedEvents();
        expect(events.map((event) => event.type)).toEqual([
          ConversationActivityEventType.participantsAdded,
        ]);
        expect(events[0]).toMatchObject({
          actor: agentActorFor('agent-1'),
          execution_id: 'round-1::execution',
          data: { participants: [member('user-3')] },
        });
      });

      it('removeAccessControlEntries records the members it removed', async () => {
        mockGetDocumentResponse(
          eventsNativeDocument({ entries: [listed('user-2'), listed('user-3')] })
        );

        await client.removeAccessControlEntries(
          'conversation-1',
          [{ type: 'user', id: 'user-2' }],
          { source: 'http_api' }
        );

        const events = indexedEvents();
        expect(events.map((event) => event.type)).toEqual([
          ConversationActivityEventType.participantsRemoved,
        ]);
        expect(events[0]).toMatchObject({
          actor: userActor,
          data: { participants: [member('user-2')] },
        });
      });
    });

    describe('metadata_updated on patchMetadata and applyTemplate', () => {
      const template = () =>
        makeTemplate(
          'tmpl-a',
          {
            severity: {
              input_type: 'SELECT',
              description: 'Sev',
              options: ['low', 'high'],
              default_value: 'low',
            },
            status: { input_type: 'SELECT', description: 'Status', options: ['open', 'closed'] },
          },
          2
        );

      beforeEach(() => {
        getTemplateMock.mockReturnValue(template());
      });

      it('patchMetadata records the changed fields it returns, with the template reference', async () => {
        mockGetDocumentResponse(
          createConversationDocumentWithTemplate({
            templateId: 'tmpl-a',
            templateVersion: 2,
            metadata: { severity: 'low' },
          })
        );

        const { changedFields } = await client.patchMetadata(
          'conversation-1',
          {
            severity: 'high',
            status: 'open',
          },
          { source: 'http_api' }
        );

        const [event] = activityOf(indexedEvents());
        expect(event.type).toBe(ConversationActivityEventType.metadataUpdated);
        expect(event.actor).toEqual(userActor);
        expect(event.data).toEqual({
          changed_fields: changedFields,
          template_id: 'tmpl-a',
          template_version: 2,
        });
        expect(changedFields).toEqual(['severity', 'status']);
      });

      it('patchMetadata records nothing for a no-op patch', async () => {
        mockGetDocumentResponse(
          createConversationDocumentWithTemplate({
            templateId: 'tmpl-a',
            templateVersion: 2,
            metadata: { severity: 'low' },
          })
        );

        await client.patchMetadata('conversation-1', { severity: 'low' }, { source: 'http_api' });

        expect(activityOf(indexedEvents())).toEqual([]);
      });

      it('patchMetadata attributes the change to the agent run that made it', async () => {
        mockGetDocumentResponse(
          createConversationDocumentWithTemplate({ templateId: 'tmpl-a', templateVersion: 2 })
        );

        await client.patchMetadata(
          'conversation-1',
          { severity: 'high' },
          {
            source: 'http_api',
            activity: { actor: agentActorFor('agent-1'), execution_id: 'round-1::execution' },
          }
        );

        expect(activityOf(indexedEvents())[0]).toMatchObject({
          actor: agentActorFor('agent-1'),
          execution_id: 'round-1::execution',
        });
      });

      it('applyTemplate records the seeded defaults on first apply and nothing on a no-op re-apply', async () => {
        mockGetDocumentResponse(createConversationDocumentWithTemplate());
        await client.applyTemplate('conversation-1', 'tmpl-a', { source: 'http_api' });

        const [first] = activityOf(indexedEvents(0));
        expect(first.type).toBe(ConversationActivityEventType.metadataUpdated);
        expect(first.data).toEqual({
          changed_fields: ['severity'],
          template_id: 'tmpl-a',
          template_version: 2,
        });

        mockGetDocumentResponse(
          createConversationDocumentWithTemplate({
            templateId: 'tmpl-a',
            templateVersion: 2,
            metadata: { severity: 'low' },
          })
        );
        await client.applyTemplate('conversation-1', 'tmpl-a', { source: 'http_api' });

        expect(activityOf(indexedEvents(1))).toEqual([]);
      });
    });

    describe('title_updated for generated titles', () => {
      const roundEvents = [
        userMessage('round-1::user_message', '2026-01-01T00:00:00.000Z'),
        terminated('round-1', '2026-01-01T00:00:05.000Z'),
      ];

      it('replaceRoundEvents appends an agent-attributed title after every stored event', async () => {
        // The round's receipt-time message is already stored, followed by a later additive event:
        // the rewritten block takes the block's position, while the title, stamped with the write
        // time, lands last so stored order and `created_at` order agree.
        const later = userMessage('later-uuid', '2026-01-01T00:01:00.000Z');
        mockGetDocumentResponse(eventsNativeDocument({ events: [roundEvents[0], later] }));

        await client.replaceRoundEvents(
          {
            id: 'conversation-1',
            roundId: 'round-1',
            events: roundEvents,
            title: 'Generated title',
          },
          { source: 'execution' }
        );

        const events = indexedEvents();
        expect(events.map((event) => event.id)).toEqual([
          'round-1::user_message',
          'round-1::execution_terminated',
          'later-uuid',
          expect.any(String),
        ]);
        expect(events[3].type).toBe(ConversationActivityEventType.titleUpdated);
        expect(events[3]).toMatchObject({
          actor: agentActorFor('agent-1'),
          execution_id: 'round-1::execution',
          data: { previous_title: 'Conversation 1', title: 'Generated title' },
        });
      });

      it('appendEvents appends the generated title after the appended events', async () => {
        mockGetDocumentResponse(eventsNativeDocument());

        await client.appendEvents(
          {
            id: 'conversation-1',
            events: roundEvents,
            title: 'Generated title',
          },
          { source: 'execution' }
        );

        const events = indexedEvents();
        expect(events.at(-1)).toMatchObject({
          type: ConversationActivityEventType.titleUpdated,
          actor: agentActorFor('agent-1'),
          execution_id: 'round-1::execution',
          data: { previous_title: 'Conversation 1', title: 'Generated title' },
        });
      });

      it('records nothing when the generated title is the stored one', async () => {
        mockGetDocumentResponse(eventsNativeDocument());

        await client.replaceRoundEvents(
          {
            id: 'conversation-1',
            roundId: 'round-1',
            events: roundEvents,
            title: 'Conversation 1',
          },
          { source: 'execution' }
        );

        expect(activityOf(indexedEvents())).toEqual([]);
      });
    });
  });

  describe('active execution', () => {
    const userMessage: ConversationEvent = {
      id: '9c2e0f11-0000-4000-8000-0000000000aa',
      type: TimelineEventType.userMessage,
      created_at: '2026-10-26T10:00:00.000Z',
      actor: { type: EventActorType.user, id: 'user-1', username: 'test-user' },
      data: { message: 'hello' },
    } as ConversationEvent;

    // The lock names the record and the timeline id its events carry; steers are stamped with the latter.
    const timelineOf = (executionId: string) => `${executionId}::execution`;
    const activeExecution = (executionId: string) => ({
      execution_id: executionId,
      timeline_execution_id: timelineOf(executionId),
    });

    const documentWithHolder = (
      executionId?: string,
      overrides: Parameters<typeof createConversationDocument>[0] = {}
    ): Document => {
      const document = createConversationDocument({
        schemaVersion: CONVERSATION_SCHEMA_VERSION,
        events: [userMessage],
        ...overrides,
      });

      return executionId === undefined
        ? document
        : {
            ...document,
            _source: {
              ...document._source,
              active_execution: activeExecution(executionId),
            },
          };
    };

    const setActiveExecution = (executionId: string) => ({
      action: 'acquire' as const,
      executionId,
      timelineExecutionId: timelineOf(executionId),
    });

    const indexedSource = (call = 0) =>
      (mockEsClient.index.mock.calls[call][0] as { document: Document['_source'] }).document;

    const secondsAgo = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString();

    const holderHeartbeat = (lastHeartbeat: string) =>
      mockExecutionClient.peek.mockResolvedValue({
        status: ExecutionStatus.running,
        eventCount: 0,
        lastHeartbeat,
      });

    const liveHolder = () => holderHeartbeat(secondsAgo(0));

    const staleHolder = () => holderHeartbeat(secondsAgo(120));

    const appendSettingActiveExecution = (update: ReturnType<typeof setActiveExecution>) =>
      client.appendEvents(
        { id: 'conversation-1', events: [], activeExecution: update },
        { source: 'execution' }
      );

    it('appendEvents setting the active execution stores it when none exists', async () => {
      mockGetDocumentResponse(documentWithHolder());
      await appendSettingActiveExecution(setActiveExecution('e2'));

      expect(indexedSource().active_execution).toEqual(activeExecution('e2'));
    });

    it('appendEvents setting the active execution throws conversationBusy while a live one holds it', async () => {
      mockGetDocumentResponse(documentWithHolder('e1'));
      liveHolder();

      const error = await appendSettingActiveExecution(setActiveExecution('e2')).catch(
        (caught: unknown) => caught
      );

      expect(isConversationBusyError(error)).toBe(true);
      expect((error as { meta: { activeExecutionId: string } }).meta.activeExecutionId).toBe('e1');
      expect(mockExecutionClient.peek).toHaveBeenCalledWith('e1');
      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('appendEvents setting the active execution takes over one whose heartbeat went stale', async () => {
      mockGetDocumentResponse(documentWithHolder('e1'));
      staleHolder();

      const result = await appendSettingActiveExecution(setActiveExecution('e2'));

      expect(indexedSource().active_execution).toEqual(activeExecution('e2'));
      expect(indexedSource()).not.toHaveProperty('execution');
      expect(result).not.toHaveProperty('execution');
    });

    it('appendEvents setting the active execution takes over one whose record is gone', async () => {
      mockGetDocumentResponse(documentWithHolder('e1'));
      mockExecutionClient.peek.mockResolvedValue(undefined);

      await appendSettingActiveExecution(setActiveExecution('e2'));

      expect(indexedSource().active_execution).toEqual(activeExecution('e2'));
    });

    const documentWithPendingChild = (childIds: string[]): Document => {
      const document = documentWithHolder();
      return {
        ...document,
        _source: {
          ...document._source,
          state: {
            prompt: { responses: {} },
            background_executions: Object.fromEntries(
              childIds.map((id) => [id, { execution_id: id, status: ExecutionStatus.running }])
            ),
          },
        },
      };
    };

    const appendConsuming = (childId: string, acquire = true) =>
      client.appendEvents(
        {
          id: 'conversation-1',
          events: [],
          ...(acquire ? { activeExecution: setActiveExecution('e2') } : {}),
          consumeBackgroundExecution: childId,
        },
        { source: 'execution' }
      );

    it('appendEvents consuming a background execution drops it in the same write, refuses once it is gone and answers busy while held', async () => {
      mockGetDocumentResponse(documentWithPendingChild(['child-1', 'child-2']));

      await appendConsuming('child-1');

      expect(indexedSource().state?.background_executions).toEqual({
        'child-2': { execution_id: 'child-2', status: ExecutionStatus.running },
      });
      expect(indexedSource().active_execution).toEqual(activeExecution('e2'));

      mockGetDocumentResponse(documentWithPendingChild(['child-2']));
      const gone = await appendConsuming('child-1').catch((caught: unknown) => caught);
      expect(isBackgroundExecutionAlreadyReportedError(gone)).toBe(true);

      const held = documentWithPendingChild([]);
      mockGetDocumentResponse({
        ...held,
        _source: { ...held._source, active_execution: activeExecution('e1') },
      });
      liveHolder();
      const busy = await appendConsuming('child-1').catch((caught: unknown) => caught);
      expect(isConversationBusyError(busy)).toBe(true);
      expect(isBackgroundExecutionAlreadyReportedError(busy)).toBe(false);
      expect(mockEsClient.index).toHaveBeenCalledTimes(1);

      // A write without an acquire asks the live holder the same way, and goes through once it is gone.
      const busyWithoutRun = await appendConsuming('child-1', false).catch(
        (caught: unknown) => caught
      );
      expect(isConversationBusyError(busyWithoutRun)).toBe(true);
      staleHolder();
      await appendConsuming('child-1', false);
      expect(indexedSource(1).active_execution).toEqual(activeExecution('e1'));
      expect(mockEsClient.index).toHaveBeenCalledTimes(2);
    });

    it('appendEvents consuming a background execution answers busy while a live run holds it, even when the entry is stored', async () => {
      // A run started after the child was stored carries the entry in memory and writes it back
      // when it ends, so consuming it underneath that run would report the child twice.
      const held = documentWithPendingChild(['child-1']);
      mockGetDocumentResponse({
        ...held,
        _source: { ...held._source, active_execution: activeExecution('e1') },
      });
      liveHolder();

      const busyWithoutRun = await appendConsuming('child-1', false).catch(
        (caught: unknown) => caught
      );
      expect(isConversationBusyError(busyWithoutRun)).toBe(true);
      const busyWithRun = await appendConsuming('child-1').catch((caught: unknown) => caught);
      expect(isConversationBusyError(busyWithRun)).toBe(true);
      expect(mockEsClient.index).not.toHaveBeenCalled();

      staleHolder();
      await appendConsuming('child-1', false);
      expect(indexedSource().state?.background_executions).toEqual({});
      expect(mockEsClient.index).toHaveBeenCalledTimes(1);
    });

    it('appendEvents setting the active execution refuses when a concurrent one wins the version conflict', async () => {
      mockGetDocumentResponse(documentWithHolder('e3'));
      mockGetDocumentResponseOnce(documentWithHolder());
      mockEsClient.index.mockRejectedValueOnce(createConflictError());
      liveHolder();

      const error = await appendSettingActiveExecution(setActiveExecution('e2')).catch(
        (caught: unknown) => caught
      );

      expect(isConversationBusyError(error)).toBe(true);
      expect((error as { meta: { activeExecutionId: string } }).meta.activeExecutionId).toBe('e3');
      expect(mockEsClient.index).toHaveBeenCalledTimes(1);
    });

    it('appendEvents setting the active execution keeps its own', async () => {
      mockGetDocumentResponse(documentWithHolder('e2'));

      await appendSettingActiveExecution(setActiveExecution('e2'));

      expect(indexedSource().active_execution).toMatchObject({ execution_id: 'e2' });
      expect(mockExecutionClient.peek).not.toHaveBeenCalled();
    });

    it('create with an active execution stores active_execution', async () => {
      mockEsClient.index.mockResolvedValue({ result: 'created', _seq_no: 0, _primary_term: 1 });
      mockGetReturnsIndexedDocument();
      const update = setActiveExecution('e2');

      const result = await client.create(
        {
          id: 'conversation-1',
          title: 'Conversation 1',
          agent_id: 'agent-1',
          rounds: [],
          activeExecution: update,
        },
        { source: 'execution' }
      );

      const indexed = indexedSource();
      expect(indexed.active_execution).toEqual(activeExecution('e2'));
      expect(indexed).not.toHaveProperty('activeExecution');
      expect(result.active_execution).toMatchObject({ execution_id: 'e2' });
    });

    const updateWithoutFields = (update: ActiveExecutionUpdate) =>
      client.update(
        { id: 'conversation-1' },
        { source: 'execution', access: 'converse', retryOnConflict: true, activeExecution: update }
      );

    it('an update without fields that sets the active execution writes only active_execution', async () => {
      const stored = documentWithHolder(undefined, { readBy: [{ userId: 'user-1' }] });
      mockGetDocumentResponse(stored);

      await updateWithoutFields(setActiveExecution('e2'));

      const indexed = indexedSource();
      expect(indexed.events).toEqual(stored._source.events);
      expect(indexed.read_by).toEqual([{ userId: 'user-1' }]);
      expect(indexed.active_execution).toMatchObject({
        execution_id: 'e2',
      });
    });

    it('an update without fields that sets or releases the active execution keeps updated_at', async () => {
      mockGetDocumentResponse(documentWithHolder(undefined, { readBy: [{ userId: 'user-1' }] }));

      await updateWithoutFields(setActiveExecution('e2'));

      expect(indexedSource().updated_at).toBe(CONVERSATION_UPDATED_AT);

      mockEsClient.index.mockClear();
      mockGetDocumentResponse(documentWithHolder('e1', { readBy: [{ userId: 'user-1' }] }));

      await updateWithoutFields({ action: 'release', executionId: 'e1' });

      expect(indexedSource().updated_at).toBe(CONVERSATION_UPDATED_AT);
    });

    it('an update without fields that releases the active execution clears only its own', async () => {
      const stored = documentWithHolder('e1', { readBy: [{ userId: 'user-1' }] });
      mockGetDocumentResponse(stored);

      await updateWithoutFields({ action: 'release', executionId: 'e1' });

      const indexed = indexedSource();
      expect(indexed.active_execution).toBeUndefined();
      expect(indexed.events).toEqual(stored._source.events);
      expect(indexed.read_by).toEqual([{ userId: 'user-1' }]);
      expect(mockExecutionClient.peek).not.toHaveBeenCalled();
    });

    it('an update without fields that releases leaves a newer holder without writing', async () => {
      mockGetDocumentResponse(documentWithHolder('e2'));

      await updateWithoutFields({ action: 'release', executionId: 'e1' });

      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('an update with fields releases in the same write', async () => {
      mockGetDocumentResponse(documentWithHolder('e1'));

      await client.update(
        { id: 'conversation-1', title: 'Renamed' },
        { source: 'http_api', activeExecution: { action: 'release', executionId: 'e1' } }
      );

      const indexed = indexedSource();
      expect(indexed.title).toBe('Renamed');
      expect(indexed.active_execution).toBeUndefined();
    });

    it('replaceRoundEvents releasing the active execution clears its own', async () => {
      mockGetDocumentResponse(documentWithHolder('e1'));

      await client.replaceRoundEvents(
        {
          id: 'conversation-1',
          roundId: 'round-1',
          events: [],
          activeExecution: { action: 'release', executionId: 'e1' },
        },
        { source: 'execution' }
      );

      expect(indexedSource().active_execution).toBeUndefined();
    });

    it('replaceRoundEvents releasing leaves a newer holder', async () => {
      mockGetDocumentResponse(documentWithHolder('e2'));

      await client.replaceRoundEvents(
        {
          id: 'conversation-1',
          roundId: 'round-1',
          events: [],
          activeExecution: { action: 'release', executionId: 'e1' },
        },
        { source: 'execution' }
      );

      expect(indexedSource().active_execution).toEqual(activeExecution('e2'));
    });

    it('appendEvents releasing the active execution clears its own', async () => {
      mockGetDocumentResponse(documentWithHolder('e1'));

      await client.appendEvents(
        {
          id: 'conversation-1',
          events: [],
          activeExecution: { action: 'release', executionId: 'e1' },
        },
        { source: 'execution' }
      );

      expect(indexedSource().active_execution).toBeUndefined();
    });

    it('markRead keeps active_execution', async () => {
      mockGetDocumentResponse(documentWithHolder('e1'));

      await client.markRead('conversation-1', true);

      expect(indexedSource().active_execution).toEqual(activeExecution('e1'));
    });

    it('get returns the stored active_execution', async () => {
      mockGetDocumentResponse(documentWithHolder('e1'));

      const conversation = await client.get('conversation-1');

      expect(conversation.active_execution).toEqual(activeExecution('e1'));
    });

    describe('appendSteer', () => {
      const actor = { type: EventActorType.user, id: 'user-1', username: 'test-user' } as const;
      const steerId = '9c2e0f11-0000-4000-8000-0000000000bb';
      const storedSteer = {
        id: steerId,
        type: TimelineEventType.userMessage,
        created_at: '2026-10-26T10:00:05.000Z',
        actor,
        data: { message: 'use a table', steer: { execution_id: timelineOf('e1') } },
      } as ConversationEvent;

      const appendSteer = () =>
        client.appendSteer(
          { id: 'conversation-1', message: 'use a table', eventId: steerId, actor },
          { source: 'http_api' }
        );

      it('stamps the message with the live holder and stores it', async () => {
        mockGetDocumentResponse(documentWithHolder('e1'));
        liveHolder();

        const result = await appendSteer();

        expect(result).toEqual({
          event: {
            id: steerId,
            type: TimelineEventType.userMessage,
            created_at: expect.any(String),
            actor,
            data: { message: 'use a table', steer: { execution_id: timelineOf('e1') } },
          },
          alreadyStored: false,
        });
        const events = indexedSource().events as ConversationEvent[];
        expect(events[events.length - 1]).toEqual(result.event);
      });

      it('answers a retry with the run the message was stamped with, also once that run has ended', async () => {
        mockGetDocumentResponse(
          documentWithHolder(undefined, { events: [userMessage, storedSteer] })
        );

        const result = await appendSteer();

        expect(result).toEqual({ event: storedSteer, alreadyStored: true });
        expect(mockEsClient.index).not.toHaveBeenCalled();
      });

      it('answers a retry as stored while the run it was stamped with waits on a prompt', async () => {
        const pausedOnPrompt = {
          id: 'e1_terminated',
          type: TimelineEventType.executionTerminated,
          created_at: '2026-10-26T10:00:06.000Z',
          actor: { type: EventActorType.agent, id: 'agent-1' },
          execution_id: 'e1',
          data: { outcome: { type: 'prompt_requested', prompts: [] } },
        } as unknown as ConversationEvent;
        mockGetDocumentResponse(
          documentWithHolder(undefined, { events: [userMessage, storedSteer, pausedOnPrompt] })
        );

        const result = await appendSteer();

        expect(result).toEqual({ event: storedSteer, alreadyStored: true });
        expect(mockEsClient.index).not.toHaveBeenCalled();
      });

      it('refuses without a live holder', async () => {
        mockGetDocumentResponse(documentWithHolder('e1'));
        staleHolder();

        const error = await appendSteer().catch((caught: unknown) => caught);

        expect(isNoActiveExecutionError(error)).toBe(true);
        expect(mockEsClient.index).not.toHaveBeenCalled();
      });

      it('refuses a public conversation before looking at the run', async () => {
        mockGetDocumentResponse(
          documentWithHolder('e1', { accessMode: ConversationAccessControlMode.Public })
        );
        liveHolder();

        const error = await appendSteer().catch((caught: unknown) => caught);

        expect(isConversationNotSteerableError(error)).toBe(true);
        expect(mockEsClient.index).not.toHaveBeenCalled();
      });

      it('refuses a thread of a public conversation', async () => {
        serveDocuments(
          documentWithHolder('e1', {
            hasAccessControl: false,
            parentConversation: { id: 'parent-1', relation: ConversationParentRelation.thread },
          }),
          createConversationDocument({
            id: 'parent-1',
            userId: 'other-user-id',
            username: 'other-user',
            accessMode: ConversationAccessControlMode.Public,
          })
        );
        liveHolder();

        const error = await appendSteer().catch((caught: unknown) => caught);

        expect(isConversationNotSteerableError(error)).toBe(true);
        expect(mockEsClient.index).not.toHaveBeenCalled();
      });

      it('refuses while the conversation waits on a prompt and no run holds it', async () => {
        mockGetDocumentResponse(
          documentWithHolder(undefined, { events: pausedRoundTimeline('round-1', ['tc1']) })
        );

        const error = await appendSteer().catch((caught: unknown) => caught);

        expect(isConversationAwaitingPromptError(error)).toBe(true);
        expect(mockEsClient.index).not.toHaveBeenCalled();
      });

      it('admits a steer to the resume of a pause, whose answer is stored only when it ends', async () => {
        mockGetDocumentResponse(
          documentWithHolder('e2', { events: pausedRoundTimeline('round-1', ['tc1']) })
        );
        liveHolder();

        const result = await appendSteer();

        expect(result.alreadyStored).toBe(false);
        expect(result.event.data).toEqual({
          message: 'use a table',
          steer: { execution_id: timelineOf('e2') },
        });
      });

      it('refuses the sixth pending steer of a run', async () => {
        const pending = Array.from({ length: STEERS_PER_RUN_MAX }, (_, index) => ({
          ...storedSteer,
          id: `pending-${index}`,
        }));
        mockGetDocumentResponse(documentWithHolder('e1', { events: [userMessage, ...pending] }));
        liveHolder();

        const error = await appendSteer().catch((caught: unknown) => caught);

        expect(isTooManyPendingSteersError(error)).toBe(true);
        expect(mockEsClient.index).not.toHaveBeenCalled();
      });

      it('refuses an event_id that names an event other than a steer of the same actor', async () => {
        mockGetDocumentResponse(documentWithHolder('e1'));
        liveHolder();

        const error = await client
          .appendSteer(
            { id: 'conversation-1', message: 'use a table', eventId: userMessage.id, actor },
            { source: 'http_api' }
          )
          .catch((caught: unknown) => caught);

        expect(error).toMatchObject({ meta: { statusCode: 400 } });
        expect(mockEsClient.index).not.toHaveBeenCalled();
      });
    });
  });
});
