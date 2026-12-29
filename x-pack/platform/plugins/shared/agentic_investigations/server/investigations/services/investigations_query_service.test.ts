/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { loggerMock } from '@kbn/logging-mocks';
import {
  DEFAULT_CONVERSATION_TITLE,
  type ConversationWithoutRoundsWithPermissions,
} from '@kbn/agent-builder-common';
import type { ConversationPublicClient } from '@kbn/agent-builder-server';
import { toKqlExpression, type KueryNode } from '@kbn/es-query';
import type { ProposalsPluginStart } from '@kbn/proposals-plugin/server';
import type { Impact } from '../../../common/impact/impact';
import type { InvestigationHypotheses } from '../../../common/hypotheses/hypotheses';
import {
  listInvestigationsQuerySchema,
  type ListInvestigationsQueryInput,
} from '../../../common/investigations/investigation';
import type { InvestigationSubject } from '../../../common/subjects/subject';
import { WrongTemplateError } from '../../assignments/errors';
import type { HypothesesService } from '../../hypotheses/services/hypotheses_service';
import type { ImpactService } from '../../impact/services/impact_service';
import { createInMemoryStorage } from '../../investigation_attachments/in_memory_storage.mock';
import { TRANSIENT_SEARCH_RETRY_DELAYS_MS } from '../../investigation_attachments/search_with_transient_retry';
import { subjectAttachment } from '../../subjects/attachments';
import { SubjectClaimsService } from '../../subjects/services/subject_claims_service';
import { subjectDocumentId, SubjectsService } from '../../subjects/services/subjects_service';
import type { SubjectClaimDocument, SubjectDocument } from '../../subjects/storage/subject_storage';
import type { InProgressResolver } from './in_progress';
import { InvestigationsQueryService } from './investigations_query_service';

const request = httpServerMock.createKibanaRequest();
const SPACE_ID = 'default';

const conversation = (
  id: string,
  overrides: Partial<ConversationWithoutRoundsWithPermissions> = {}
): ConversationWithoutRoundsWithPermissions =>
  ({
    id,
    title: `Investigation ${id}`,
    agent_id: 'agent-1',
    template_id: 'investigation',
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    metadata: { status: 'open' },
    attachments: [],
    permissions: { rename: true, delete: true, update_access_control: true },
    ...overrides,
  }) as ConversationWithoutRoundsWithPermissions;

const subject = (
  conversationId: string,
  subjectId: string,
  overrides: Partial<InvestigationSubject> = {}
): InvestigationSubject => ({
  id: `doc-${conversationId}-${subjectId}`,
  spaceId: SPACE_ID,
  conversationId,
  subjectType: 'alert',
  subjectId,
  createdAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

const impact = (conversationId: string, overrides: Partial<Impact> = {}): Impact => ({
  id: `impact-${conversationId}`,
  spaceId: SPACE_ID,
  conversationId,
  summary: 'Checkout is down',
  entities: [{ id: 'checkout', name: 'checkout', featureId: 'f-1' }],
  createdAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

const parseQuery = (query: ListInvestigationsQueryInput = {}) =>
  listInvestigationsQuerySchema.parse(query);

const setup = ({
  searchResults = [],
  bulkGetResults = [],
  subjects = [],
  impacts = [],
  hypotheses,
  inProgressIds = [],
  runStatuses = {},
  proposals,
  attachmentHolders = [],
}: {
  searchResults?: ConversationWithoutRoundsWithPermissions[];
  bulkGetResults?: ConversationWithoutRoundsWithPermissions[];
  subjects?: InvestigationSubject[];
  impacts?: Impact[];
  hypotheses?: InvestigationHypotheses;
  inProgressIds?: string[];
  /** Investigation id to the run status the resolver reports for it. */
  runStatuses?: Record<string, 'failed' | 'incomplete'>;
  proposals?: ProposalsPluginStart;
  /** What a search by attachment id returns: conversations that hold such an attachment. */
  attachmentHolders?: ConversationWithoutRoundsWithPermissions[];
} = {}) => {
  const client = {
    get: jest.fn(),
    search: jest.fn(async ({ filter }: { filter: KueryNode; page?: number; perPage?: number }) => {
      const results = isAttachmentLookup(filter) ? attachmentHolders : searchResults;
      return { results, total: results.length };
    }),
    bulkGet: jest
      .fn()
      .mockImplementation(
        async (ids: string[]) =>
          new Map(bulkGetResults.filter(({ id }) => ids.includes(id)).map((c) => [c.id, c]))
      ),
  };
  const subjectSearch = jest.fn().mockResolvedValue([]);
  const subjectsService = {
    listByConversationIds: jest.fn(async (ids: string[]) =>
      subjects.filter(({ conversationId }) => ids.includes(conversationId))
    ),
    findConversationIdsBySubjects: jest.fn().mockResolvedValue([]),
    getDocumentService: () => ({ searchConversationIds: subjectSearch }),
  };
  const impactSearch = jest.fn().mockResolvedValue([]);
  const impactService = {
    listByConversationIds: jest.fn(async (ids: string[]) =>
      impacts.filter(({ conversationId }) => ids.includes(conversationId))
    ),
    findByConversationId: jest.fn(async (id: string) =>
      impacts.find(({ conversationId }) => conversationId === id)
    ),
    getDocumentService: () => ({ searchConversationIds: impactSearch }),
  };
  const hypothesesService = {
    findByConversationId: jest.fn().mockResolvedValue(hypotheses),
  };
  const inProgress = {
    findInProgressIds: jest.fn(
      async (_r: unknown, _s: string, conversations: Array<{ id: string }>) =>
        new Set(conversations.map(({ id }) => id).filter((id) => inProgressIds.includes(id)))
    ),
    isInProgress: jest.fn(async (_r: unknown, _s: string, { id }: { id: string }) =>
      inProgressIds.includes(id)
    ),
    findRunStatuses: jest.fn(
      async (_r: unknown, _s: string, conversations: Array<{ id: string }>) =>
        new Map(
          conversations
            .filter(({ id }) => runStatuses[id] !== undefined)
            .map(({ id }) => [id, runStatuses[id]])
        )
    ),
  };
  const service = new InvestigationsQueryService({
    getConversationClient: async () => client as unknown as ConversationPublicClient,
    getSpaceId: () => SPACE_ID,
    getImpactService: () => impactService as unknown as ImpactService,
    getSubjectsService: () => subjectsService as unknown as SubjectsService,
    getHypothesesService: () => hypothesesService as unknown as HypothesesService,
    getProposals: () => proposals,
    inProgress: inProgress as unknown as InProgressResolver,
    logger: loggerMock.create(),
  });
  return { service, client, subjectsService, subjectSearch, impactSearch, inProgress };
};

const isAttachmentLookup = (filter: KueryNode): boolean =>
  toKqlExpression(filter).includes('attachment_id');

const searchFilter = (client: { search: jest.Mock }): string =>
  toKqlExpression(client.search.mock.calls[0][0].filter as KueryNode);

describe('InvestigationsQueryService', () => {
  describe('get', () => {
    it('joins the conversation with its subjects, impact, hypotheses, and in-progress state', async () => {
      const hypotheses: InvestigationHypotheses = {
        id: 'hyp-conv-1',
        spaceId: SPACE_ID,
        conversationId: 'conv-1',
        hypotheses: [{ candidate: 'Bad deploy', confidence: 0.8, status: 'confirmed' }],
        createdAt: '2026-01-01T00:00:00.000Z',
      };
      const { service, client, inProgress } = setup({
        subjects: [
          subject('conv-1', 'alert-2', { createdAt: '2026-01-02T00:00:00.000Z' }),
          subject('conv-1', 'alert-1', {
            triggerType: 'automatic',
            summary: 'High latency',
            via: { label: 'Payments alerts', locator: { id: 'L', params: { a: '1' } } },
          }),
        ],
        impacts: [impact('conv-1')],
        hypotheses,
        inProgressIds: ['conv-1'],
      });
      client.get.mockResolvedValue({
        ...conversation('conv-1', {
          metadata: {
            status: 'open',
            severity: 'high',
            summary: 'What happened',
            verdict: 'Root cause',
            workflow_execution_ids: ['exec-1'],
          },
        }),
        attachments: [],
      });

      const investigation = await service.get(request, 'conv-1');

      expect(inProgress.isInProgress).toHaveBeenCalledWith(
        request,
        SPACE_ID,
        expect.objectContaining({
          id: 'conv-1',
          metadata: expect.objectContaining({ workflow_execution_ids: ['exec-1'] }),
        })
      );

      expect(investigation).toEqual({
        id: 'conv-1',
        title: 'Investigation conv-1',
        title_pending: false,
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
        agent_id: 'agent-1',
        metadata: {
          status: 'open',
          severity: 'high',
          summary: 'What happened',
          verdict: 'Root cause',
        },
        in_progress: true,
        subjects: [
          {
            type: 'alert',
            id: 'alert-1',
            summary: 'High latency',
            trigger_type: 'automatic',
            via: { label: 'Payments alerts', locator: { id: 'L', params: { a: '1' } } },
            created_at: '2026-01-01T00:00:00.000Z',
          },
          { type: 'alert', id: 'alert-2', created_at: '2026-01-02T00:00:00.000Z' },
        ],
        impact: {
          summary: 'Checkout is down',
          entities: [{ id: 'checkout', name: 'checkout', feature_id: 'f-1' }],
          created_at: '2026-01-01T00:00:00.000Z',
        },
        hypotheses: {
          hypotheses: hypotheses.hypotheses,
          created_at: '2026-01-01T00:00:00.000Z',
        },
        proposals: [],
      });
    });

    it('hides documents whose attachment the user removed', async () => {
      const { service, client } = setup({
        subjects: [subject('conv-1', 'alert-1'), subject('conv-1', 'alert-2')],
        impacts: [impact('conv-1')],
      });
      client.get.mockResolvedValue({
        ...conversation('conv-1'),
        attachments: [
          { id: 'doc-conv-1-alert-1', active: false },
          { id: 'impact-conv-1', active: false },
        ],
      });

      const investigation = await service.get(request, 'conv-1');

      expect(investigation.subjects.map(({ id }) => id)).toEqual(['alert-2']);
      expect(investigation.impact).toBeUndefined();
    });

    it('retries reading a conversation whose new index has no shard available yet', async () => {
      jest.useFakeTimers();
      try {
        const { service, client } = setup();
        const noShardAvailable = Object.assign(new Error('no_shard_available_action_exception'), {
          meta: {
            statusCode: 503,
            body: { error: { type: 'no_shard_available_action_exception' } },
          },
        });
        client.get
          .mockRejectedValueOnce(noShardAvailable)
          .mockResolvedValueOnce(conversation('conv-1'));

        const investigation = service.get(request, 'conv-1');
        await jest.advanceTimersByTimeAsync(TRANSIENT_SEARCH_RETRY_DELAYS_MS[0]);

        await expect(investigation).resolves.toMatchObject({ id: 'conv-1' });
        expect(client.get).toHaveBeenCalledTimes(2);
      } finally {
        jest.useRealTimers();
      }
    });

    it.each(['get', 'assertCanRead'] as const)('rejects another template on %s', async (read) => {
      const { service, client } = setup();
      client.get.mockResolvedValue(conversation('conv-1', { template_id: 'escalation' }));

      await expect(service[read](request, 'conv-1')).rejects.toBeInstanceOf(WrongTemplateError);
    });

    it('checks readability without loading related investigation data', async () => {
      const { service, client, subjectsService, inProgress } = setup();
      client.get.mockResolvedValue(conversation('conv-1'));

      await service.assertCanRead(request, 'conv-1');

      expect(subjectsService.listByConversationIds).not.toHaveBeenCalled();
      expect(inProgress.isInProgress).not.toHaveBeenCalled();
    });

    it('lists live proposals when the caller may read them', async () => {
      const list = jest.fn().mockResolvedValue({
        proposals: [
          {
            id: 'p-1',
            title: 'Roll back',
            comment: 'Roll back the deploy',
            status: 'pending',
            impact: 'high',
            confidence: 'medium',
            createdAt: '2026-01-01T00:00:00.000Z',
            actionInput: { secret: true },
          },
        ],
        total: 1,
      });
      const proposals = {
        getProposalsService: () => ({ list }),
        getProposalPrivileges: () => ({ assertCanRead: jest.fn().mockResolvedValue(undefined) }),
      } as unknown as ProposalsPluginStart;
      const { service, client } = setup({ proposals });
      client.get.mockResolvedValue(conversation('conv-1'));

      const { proposals: found } = await service.get(request, 'conv-1');

      expect(found).toEqual([
        {
          id: 'p-1',
          title: 'Roll back',
          comment: 'Roll back the deploy',
          status: 'pending',
          impact: 'high',
          confidence: 'medium',
          created_at: '2026-01-01T00:00:00.000Z',
        },
      ]);
      expect(list).toHaveBeenCalledWith(
        expect.objectContaining({ conversationId: 'conv-1', excludeSuperseded: true }),
        SPACE_ID,
        request
      );
    });

    it('returns no proposals when the caller may not read them', async () => {
      const list = jest.fn();
      const proposals = {
        getProposalsService: () => ({ list }),
        getProposalPrivileges: () => ({
          assertCanRead: jest.fn().mockRejectedValue(new Error('forbidden')),
        }),
      } as unknown as ProposalsPluginStart;
      const { service, client } = setup({ proposals });
      client.get.mockResolvedValue(conversation('conv-1'));

      await expect(service.get(request, 'conv-1')).resolves.toEqual(
        expect.objectContaining({ proposals: [] })
      );
      expect(list).not.toHaveBeenCalled();
    });
  });

  describe('list', () => {
    it('searches investigation conversations and pushes status, severity, and dates into the filter', async () => {
      const { service, client } = setup({ searchResults: [] });

      await service.list(
        request,
        parseQuery({
          status: 'open',
          severity: ['high', 'critical'],
          created_after: '2026-01-01T00:00:00.000Z',
          sort_field: 'updated_at',
          sort_order: 'asc',
        })
      );

      expect(client.bulkGet).not.toHaveBeenCalled();
      expect(client.search).toHaveBeenCalledWith(
        expect.objectContaining({
          sort: { field: 'updated_at', order: 'asc' },
          page: 1,
          perPage: 1000,
        })
      );
      const filter = searchFilter(client);
      expect(filter).toContain('template_id: investigation');
      expect(filter).toContain('NOT metadata.status: closed');
      expect(filter).toContain('metadata.severity: high');
      expect(filter).toContain('metadata.severity: critical');
      expect(filter).toContain('created_at >= 2026-01-01T00\\:00\\:00.000Z');
    });

    it('keeps only investigations assigned to any of the assignee filter uids', async () => {
      const { service, client } = setup({
        searchResults: [
          conversation('mine', { metadata: { assignees: ['u1'] } }),
          conversation('theirs', { metadata: { assignees: ['u2'] } }),
          conversation('nobody', {}),
        ],
      });

      const response = await service.list(request, parseQuery({ assignee: ['u1', 'u3'] }));

      expect(response.results.map(({ id }) => id)).toEqual(['mine']);
      expect(searchFilter(client)).toContain('(metadata.assignees: u1 OR metadata.assignees: u3)');
    });

    it('matches unassigned investigations for assignee=none, including cleared assignees', async () => {
      const { service, client } = setup({
        searchResults: [
          conversation('mine', { metadata: { assignees: ['u1'] } }),
          conversation('theirs', { metadata: { assignees: ['u2'] } }),
          conversation('cleared', { metadata: { assignees: [] } }),
          conversation('nobody', {}),
        ],
      });

      const response = await service.list(request, parseQuery({ assignee: ['none', 'u1'] }));

      expect(response.results.map(({ id }) => id).sort()).toEqual(['cleared', 'mine', 'nobody']);
      expect(searchFilter(client)).toContain(
        '(NOT metadata.assignees: * OR metadata.assignees: u1)'
      );
    });

    it('pushes the last-modified window into the search filter', async () => {
      const { service, client } = setup({ searchResults: [] });

      await service.list(
        request,
        parseQuery({
          updated_after: '2026-01-01T00:00:00.000Z',
          updated_before: '2026-01-04T00:00:00.000Z',
        })
      );

      const filter = searchFilter(client);
      expect(filter).toContain('updated_at >= 2026-01-01T00\\:00\\:00.000Z');
      expect(filter).toContain('updated_at <= 2026-01-04T00\\:00\\:00.000Z');
    });

    it('drops conversations modified outside the last-modified window', async () => {
      const { service } = setup({
        searchResults: [
          conversation('old', { updated_at: '2025-12-30T00:00:00.000Z' }),
          conversation('in', { updated_at: '2026-01-02T00:00:00.000Z' }),
          conversation('future', { updated_at: '2026-01-09T00:00:00.000Z' }),
        ],
      });

      const response = await service.list(
        request,
        parseQuery({
          updated_after: '2026-01-01T00:00:00.000Z',
          updated_before: '2026-01-04T00:00:00.000Z',
        })
      );

      expect(response.results.map(({ id }) => id)).toEqual(['in']);
    });

    it('pages, sorts, and hydrates only the requested page', async () => {
      const { service, subjectsService } = setup({
        searchResults: [
          conversation('a', { created_at: '2026-01-01T00:00:00.000Z' }),
          conversation('b', { created_at: '2026-01-03T00:00:00.000Z' }),
          conversation('c', { created_at: '2026-01-02T00:00:00.000Z' }),
        ],
      });

      const response = await service.list(request, parseQuery({ page: 2, per_page: 1 }));

      expect(response.pagination).toEqual({ total: 3, page: 2, per_page: 1 });
      expect(response.results.map(({ id }) => id)).toEqual(['c']);
      expect(subjectsService.listByConversationIds).toHaveBeenCalledWith(['c'], SPACE_ID);
    });

    it('sorts by severity rank, unknown severity last when descending', async () => {
      const { service, client } = setup({
        searchResults: [
          conversation('low', { metadata: { severity: 'low' } }),
          conversation('none'),
          conversation('critical', { metadata: { severity: 'critical' } }),
          conversation('medium', { metadata: { severity: 'medium' } }),
        ],
      });

      const { results } = await service.list(request, parseQuery({ sort_field: 'severity' }));

      expect(results.map(({ id }) => id)).toEqual(['critical', 'medium', 'low', 'none']);
      expect(client.search).toHaveBeenCalledWith(
        expect.objectContaining({ sort: { field: 'updated_at', order: 'desc' } })
      );
    });

    it.each([
      ['asc', ['a', 'b-new', 'b-old', 'c']],
      ['desc', ['c', 'b-new', 'b-old', 'a']],
    ] as const)('sorts by title case-insensitively, %s', async (sortOrder, expected) => {
      const { service, client } = setup({
        searchResults: [
          conversation('b-old', { title: 'beta', updated_at: '2026-01-01T00:00:00.000Z' }),
          conversation('c', { title: 'Charlie' }),
          conversation('b-new', { title: 'Beta', updated_at: '2026-01-02T00:00:00.000Z' }),
          conversation('a', { title: 'alpha' }),
        ],
      });

      const { results } = await service.list(
        request,
        parseQuery({ sort_field: 'title', sort_order: sortOrder })
      );

      expect(results.map(({ id }) => id)).toEqual(expected);
      expect(client.search).toHaveBeenCalledWith(
        expect.objectContaining({ sort: { field: 'title', order: sortOrder } })
      );
    });

    it('starts from the subject index for subject filters and reads the candidates as the caller', async () => {
      const { service, client, subjectSearch } = setup({
        bulkGetResults: [conversation('conv-1'), conversation('other', { template_id: 'x' })],
      });
      subjectSearch.mockResolvedValue(['conv-1', 'other', 'inaccessible']);

      const { results } = await service.list(
        request,
        parseQuery({ subject_type: 'alert', subject_id: ['alert-1', 'alert-2'] })
      );

      expect(subjectSearch).toHaveBeenCalledWith({
        spaceId: SPACE_ID,
        size: 10_000,
        filter: [
          { terms: { subjectType: ['alert'] } },
          { terms: { subjectId: ['alert-1', 'alert-2'] } },
        ],
      });
      expect(client.search).not.toHaveBeenCalled();
      expect(client.bulkGet).toHaveBeenCalledWith(['conv-1', 'other', 'inaccessible']);
      expect(results.map(({ id }) => id)).toEqual(['conv-1']);
    });

    it('intersects the entity filter with the subject filter', async () => {
      const { service, client, subjectSearch, impactSearch } = setup({
        bulkGetResults: [conversation('conv-2')],
      });
      subjectSearch.mockResolvedValue(['conv-1', 'conv-2']);
      impactSearch.mockResolvedValue(['conv-2', 'conv-3']);

      await service.list(
        request,
        parseQuery({ subject_id: 'alert-1', entity: ['checkout', 'cart'] })
      );

      expect(impactSearch).toHaveBeenCalledWith({
        spaceId: SPACE_ID,
        size: 10_000,
        filter: [
          {
            nested: {
              path: 'entities',
              query: {
                bool: {
                  should: [
                    { terms: { 'entities.id': ['checkout', 'cart'] } },
                    { terms: { 'entities.name': ['checkout', 'cart'] } },
                  ],
                  minimum_should_match: 1,
                },
              },
            },
          },
        ],
      });
      expect(client.bulkGet).toHaveBeenCalledWith(['conv-2']);
    });

    it('matches any of several entities', async () => {
      const { service, impactSearch } = setup({ bulkGetResults: [conversation('conv-1')] });
      impactSearch.mockResolvedValue(['conv-1']);

      await service.list(request, parseQuery({ entity: ['checkout', 'cart'] }));

      expect(impactSearch).toHaveBeenCalledWith(
        expect.objectContaining({
          filter: [
            {
              nested: {
                path: 'entities',
                query: {
                  bool: {
                    should: [
                      { terms: { 'entities.id': ['checkout', 'cart'] } },
                      { terms: { 'entities.name': ['checkout', 'cart'] } },
                    ],
                    minimum_should_match: 1,
                  },
                },
              },
            },
          ],
        })
      );
    });

    it('reports the run status of investigations that are not in progress', async () => {
      const { service } = setup({
        searchResults: [conversation('broke'), conversation('partial'), conversation('fine')],
        runStatuses: { broke: 'failed', partial: 'incomplete' },
      });

      const response = await service.list(request, parseQuery({}));

      const byId = new Map(response.results.map((result) => [result.id, result.run_status]));
      expect(byId.get('broke')).toBe('failed');
      expect(byId.get('partial')).toBe('incomplete');
      expect(byId.get('fine')).toBeUndefined();
    });

    it('leaves the run status out while a worker is running again', async () => {
      const { service } = setup({
        searchResults: [conversation('retrying')],
        inProgressIds: ['retrying'],
        runStatuses: { retrying: 'failed' },
      });

      const response = await service.list(request, parseQuery({}));

      expect(response.results[0].run_status).toBeUndefined();
    });

    it('does not let candidates the caller cannot read take the slots of their own matches', async () => {
      // 1,500 subject matches: the first 1,200 are other users' private investigations.
      const ids = Array.from({ length: 1500 }, (_, i) => `conv-${i}`);
      const readable = ids
        .slice(1200)
        .map((id, i) =>
          conversation(id, { updated_at: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString() })
        );
      const { service, client, subjectSearch } = setup({ bulkGetResults: readable });
      subjectSearch.mockResolvedValue(ids);

      const response = await service.list(
        request,
        parseQuery({ subject_id: 'alert-1', sort_field: 'updated_at', per_page: 100 })
      );

      // Every candidate is read as the caller, in chunks, before anything is capped.
      expect(client.bulkGet).toHaveBeenCalledTimes(2);
      expect(client.bulkGet.mock.calls.flatMap(([chunk]) => chunk)).toEqual(ids);
      expect(response.pagination.total).toBe(300);
      expect(response.results[0].id).toBe('conv-1499');
    });

    it('caps the candidates after the access check, keeping the first ones in sort order', async () => {
      const ids = Array.from({ length: 1200 }, (_, i) => `conv-${i}`);
      const readable = ids.map((id, i) =>
        conversation(id, { created_at: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString() })
      );
      const { service, subjectSearch } = setup({ bulkGetResults: readable });
      subjectSearch.mockResolvedValue(ids);

      const response = await service.list(
        request,
        parseQuery({ subject_id: 'alert-1', sort_field: 'created_at', sort_order: 'desc' })
      );

      expect(response.pagination.total).toBe(1000);
      expect(response.results[0].id).toBe('conv-1199');
    });

    it('returns nothing without reading conversations when the side indexes match nothing', async () => {
      const { service, client, impactSearch } = setup();
      impactSearch.mockResolvedValue([]);

      const response = await service.list(request, parseQuery({ entity: 'checkout' }));

      expect(response.results).toEqual([]);
      expect(client.bulkGet).not.toHaveBeenCalled();
      expect(client.search).not.toHaveBeenCalled();
    });

    it('resolves the in-progress state for the returned page only', async () => {
      const { service, inProgress } = setup({
        searchResults: [
          conversation('newest', { created_at: '2026-01-03T00:00:00.000Z' }),
          conversation('busy', { created_at: '2026-01-02T00:00:00.000Z' }),
          conversation('oldest', { created_at: '2026-01-01T00:00:00.000Z' }),
        ],
        inProgressIds: ['busy', 'oldest'],
      });

      const response = await service.list(request, parseQuery({ per_page: 2 }));

      expect(inProgress.findInProgressIds).toHaveBeenCalledTimes(1);
      expect(inProgress.findInProgressIds).toHaveBeenCalledWith(request, SPACE_ID, [
        expect.objectContaining({ id: 'newest' }),
        expect.objectContaining({ id: 'busy' }),
      ]);
      expect(response.results.map(({ id, in_progress: busy }) => ({ id, busy }))).toEqual([
        { id: 'newest', busy: false },
        { id: 'busy', busy: true },
      ]);
    });

    it('resolves in_progress=true once over every candidate and pages the ones in progress', async () => {
      const { service, inProgress } = setup({
        searchResults: [
          conversation('idle', { created_at: '2026-01-03T00:00:00.000Z' }),
          conversation('busy-new', { created_at: '2026-01-02T00:00:00.000Z' }),
          conversation('busy-old', { created_at: '2026-01-01T00:00:00.000Z' }),
        ],
        inProgressIds: ['busy-new', 'busy-old'],
      });

      const response = await service.list(
        request,
        parseQuery({ in_progress: 'true', per_page: 1 })
      );

      // The page reuses the state the filter resolved instead of resolving it again.
      expect(inProgress.findInProgressIds).toHaveBeenCalledTimes(1);
      expect(inProgress.findInProgressIds).toHaveBeenCalledWith(request, SPACE_ID, [
        expect.objectContaining({ id: 'idle' }),
        expect.objectContaining({ id: 'busy-new' }),
        expect.objectContaining({ id: 'busy-old' }),
      ]);
      expect(response.pagination.total).toBe(2);
      expect(response.results.map(({ id, in_progress: busy }) => ({ id, busy }))).toEqual([
        { id: 'busy-new', busy: true },
      ]);
    });

    it('searches open investigations with workflow executions, most recently updated first, for in_progress=true', async () => {
      const { service, client } = setup();

      await service.list(request, parseQuery({ in_progress: 'true', sort_field: 'created_at' }));

      expect(client.search).toHaveBeenCalledWith(
        expect.objectContaining({ sort: { field: 'updated_at', order: 'desc' } })
      );
      const filter = searchFilter(client);
      expect(filter).toContain('NOT metadata.status: closed');
      expect(filter).toContain('metadata.workflow_execution_ids: *');
    });

    it('excludes the investigations in progress for in_progress=false, without narrowing the search', async () => {
      const { service, client } = setup({
        searchResults: [conversation('busy'), conversation('idle')],
        inProgressIds: ['busy'],
      });

      const response = await service.list(request, parseQuery({ in_progress: 'false' }));

      expect(response.results.map(({ id, in_progress: busy }) => ({ id, busy }))).toEqual([
        { id: 'idle', busy: false },
      ]);
      expect(client.search).toHaveBeenCalledWith(
        expect.objectContaining({ sort: { field: 'created_at', order: 'desc' } })
      );
      expect(searchFilter(client)).not.toContain('workflow_execution_ids');
    });

    it('reads the requested ids as the caller', async () => {
      const { service, client } = setup({
        bulkGetResults: [conversation('conv-1'), conversation('conv-2')],
      });

      const response = await service.list(request, parseQuery({ id: ['conv-1', 'conv-2'] }));

      expect(client.bulkGet).toHaveBeenCalledWith(['conv-1', 'conv-2']);
      expect(client.search).not.toHaveBeenCalled();
      expect(response.results.map(({ id }) => id).sort()).toEqual(['conv-1', 'conv-2']);
    });

    it('matches investigations without a severity for severity=none, in memory', async () => {
      const { service, client } = setup({
        searchResults: [
          conversation('rated', { metadata: { status: 'open', severity: 'high' } }),
          conversation('unrated'),
        ],
      });

      const response = await service.list(request, parseQuery({ severity: 'none' }));

      expect(response.results.map(({ id }) => id)).toEqual(['unrated']);
      expect(searchFilter(client)).not.toContain('metadata.severity');
    });

    it('counts pending proposals per investigation when the caller may read them', async () => {
      const countPendingByConversationIds = jest.fn().mockResolvedValue(new Map([['conv-1', 2]]));
      const proposals = {
        getProposalsService: () => ({ countPendingByConversationIds }),
        getProposalPrivileges: () => ({ assertCanRead: jest.fn().mockResolvedValue(undefined) }),
      } as unknown as ProposalsPluginStart;
      const { service } = setup({
        searchResults: [conversation('conv-1'), conversation('conv-2')],
        proposals,
      });

      const { results } = await service.list(request, parseQuery());

      expect(countPendingByConversationIds).toHaveBeenCalledWith(['conv-1', 'conv-2'], SPACE_ID);
      expect(results.map((item) => [item.id, item.pending_proposal_count])).toEqual([
        ['conv-1', 2],
        ['conv-2', 0],
      ]);
    });

    it('leaves the pending proposal count out when the caller may not read proposals', async () => {
      const countPendingByConversationIds = jest.fn();
      const proposals = {
        getProposalsService: () => ({ countPendingByConversationIds }),
        getProposalPrivileges: () => ({
          assertCanRead: jest.fn().mockRejectedValue(new Error('forbidden')),
        }),
      } as unknown as ProposalsPluginStart;
      const { service } = setup({ searchResults: [conversation('conv-1')], proposals });

      const { results } = await service.list(request, parseQuery());

      expect(countPendingByConversationIds).not.toHaveBeenCalled();
      expect(results[0]).not.toHaveProperty('pending_proposal_count');
    });

    describe('assignee, pending proposal and status filters', () => {
      const withPending = (pending: Record<string, Record<string, number>>) => {
        const countPendingByConversationAndCategory = jest
          .fn()
          .mockResolvedValue(new Map(Object.entries(pending)));
        const proposals = {
          getProposalsService: () => ({
            countPendingByConversationAndCategory,
            countPendingByConversationIds: jest.fn().mockResolvedValue(new Map()),
          }),
          getProposalPrivileges: () => ({ assertCanRead: jest.fn().mockResolvedValue(undefined) }),
        } as unknown as ProposalsPluginStart;
        return { proposals, countPendingByConversationAndCategory };
      };

      it('filters by assignee uid and by none, in memory', async () => {
        const { service } = setup({
          searchResults: [
            conversation('mine', { metadata: { status: 'open', assignees: ['u-1', 'u-2'] } }),
            conversation('theirs', { metadata: { status: 'open', assignees: ['u-3'] } }),
            conversation('nobody'),
          ],
        });

        const assigned = await service.list(request, parseQuery({ assignee: 'u-2' }));
        const unassigned = await service.list(request, parseQuery({ assignee: 'none' }));
        const either = await service.list(request, parseQuery({ assignee: ['u-3', 'none'] }));

        expect(assigned.results.map(({ id }) => id)).toEqual(['mine']);
        expect(unassigned.results.map(({ id }) => id)).toEqual(['nobody']);
        expect(either.results.map(({ id }) => id).sort()).toEqual(['nobody', 'theirs']);
      });

      it('restricts to investigations with a pending proposal in the category', async () => {
        const { proposals, countPendingByConversationAndCategory } = withPending({
          'conv-2': { respond: 1 },
        });
        const { service, client } = setup({
          bulkGetResults: [conversation('conv-1'), conversation('conv-2')],
          proposals,
        });

        const { results } = await service.list(
          request,
          parseQuery({ proposal_category: 'respond' })
        );

        expect(countPendingByConversationAndCategory).toHaveBeenCalledWith(
          expect.objectContaining({ categories: ['respond'] }),
          SPACE_ID
        );
        expect(client.bulkGet).toHaveBeenCalledWith(['conv-2']);
        expect(results.map(({ id }) => id)).toEqual(['conv-2']);
        expect(results[0].pending_proposals_by_category).toEqual({ respond: 1 });
      });

      it('excludes investigations with a pending proposal for has_pending_proposal=false', async () => {
        const { proposals } = withPending({ 'conv-1': { configure: 2 } });
        const { service } = setup({
          searchResults: [conversation('conv-1'), conversation('conv-2')],
          proposals,
        });

        const none = await service.list(request, parseQuery({ has_pending_proposal: 'false' }));

        expect(none.results.map(({ id }) => id)).toEqual(['conv-2']);
      });

      it('matches nothing for a pending proposal filter when proposals cannot be read', async () => {
        const { service } = setup({ searchResults: [conversation('conv-1')] });

        const { results, pagination } = await service.list(
          request,
          parseQuery({ has_pending_proposal: 'true' })
        );

        expect(results).toEqual([]);
        expect(pagination.total).toBe(0);
      });
    });

    describe('entity name search and histogram', () => {
      it('matches a term against impacted entity names as well as the text', async () => {
        const { service, impactSearch } = setup({
          searchResults: [conversation('conv-1'), conversation('conv-2')],
        });
        impactSearch.mockResolvedValue(['conv-2']);

        const { results } = await service.list(request, parseQuery({ query: 'Payment-GW' }));

        expect(results.map(({ id }) => id)).toEqual(['conv-2']);
        expect(impactSearch).toHaveBeenCalledWith(
          expect.objectContaining({
            filter: [
              {
                nested: {
                  path: 'entities',
                  query: {
                    wildcard: {
                      'entities.name': { value: '*payment-gw*', case_insensitive: true },
                    },
                  },
                },
              },
            ],
          })
        );
      });

      it('escapes wildcard characters typed into the search', async () => {
        const { service, impactSearch } = setup({ searchResults: [conversation('conv-1')] });

        await service.list(request, parseQuery({ query: 'a*b?' }));

        expect(
          impactSearch.mock.calls[0][0].filter[0].nested.query.wildcard['entities.name'].value
        ).toBe('*a\\*b\\?*');
      });

      it('counts investigations per creation-time bucket and severity', async () => {
        const at = (iso: string, severity?: string) =>
          conversation(`c-${iso}-${severity}`, {
            created_at: iso,
            metadata: { status: 'open', ...(severity && { severity }) },
          });
        const { service } = setup({
          searchResults: [
            at('2026-01-01T00:30:00.000Z', 'critical'),
            at('2026-01-01T00:40:00.000Z', 'critical'),
            at('2026-01-01T01:30:00.000Z', 'low'),
            at('2026-01-01T01:45:00.000Z'),
          ],
        });

        const histogram = await service.histogram(request, {
          ...parseQuery({
            created_after: '2026-01-01T00:00:00.000Z',
            created_before: '2026-01-01T02:00:00.000Z',
          }),
          buckets: 2,
        });

        expect(histogram.buckets.map(({ counts }) => counts)).toEqual([
          { low: 0, medium: 0, high: 0, critical: 2 },
          { low: 1, medium: 0, high: 0, critical: 0 },
        ]);
        expect(histogram.max).toBe(2);
        expect(histogram.buckets[0]).toMatchObject({
          from: '2026-01-01T00:00:00.000Z',
          to: '2026-01-01T01:00:00.000Z',
        });
      });
    });

    describe('facets', () => {
      it('counts status, severity, assignee and pending categories, ignoring each own filter', async () => {
        const countPendingByConversationAndCategory = jest.fn(
          async ({ conversationIds }: { conversationIds?: string[] }) =>
            new Map(
              Object.entries({ a: { respond: 1 }, b: { respond: 1, configure: 1 } }).filter(
                ([id]) => conversationIds?.includes(id) ?? true
              )
            )
        );
        const proposals = {
          getProposalsService: () => ({ countPendingByConversationAndCategory }),
          getProposalPrivileges: () => ({ assertCanRead: jest.fn().mockResolvedValue(undefined) }),
        } as unknown as ProposalsPluginStart;
        const { service } = setup({
          proposals,
          inProgressIds: ['b'],
          searchResults: [
            conversation('a', {
              metadata: { status: 'open', severity: 'high', assignees: ['u-1'] },
            }),
            conversation('b', { metadata: { status: 'open', assignees: ['u-1', 'u-2'] } }),
            conversation('c', { metadata: { status: 'closed', severity: 'low' } }),
          ],
        });

        const facets = await service.facets(request, parseQuery({ severity: 'high' }));

        // Severity ignores its own filter, so every investigation is counted there.
        expect(facets.severity).toEqual({ low: 1, medium: 0, high: 1, critical: 0, none: 1 });
        // The other facets count only what the severity filter keeps.
        expect(facets.total).toBe(1);
        expect(facets.status).toEqual({ open: 1, in_progress: 0, closed: 0 });
        expect(facets.assignee).toEqual({ 'u-1': 1 });
        expect(facets.proposal_category).toEqual({ respond: 1 });
        expect(facets.has_pending_proposal).toEqual({ yes: 1, no: 0 });
      });

      it('counts investigations per impacted entity, ignoring the entity filter', async () => {
        const { service, impactSearch } = setup({
          searchResults: [conversation('a'), conversation('b')],
          impacts: [
            impact('a', { entities: [{ id: 'h-1', name: 'host-1' }, { id: 'u-1' }] }),
            impact('b', { entities: [{ id: 'h-1', name: 'host-1' }] }),
          ],
        });
        impactSearch.mockResolvedValue(['a']);

        const facets = await service.facets(request, parseQuery({ entity: 'u-1' }));

        expect(facets.entity).toEqual({ 'host-1': 2, 'u-1': 1 });
      });
    });

    it('matches free text against the title, summary, and verdict', async () => {
      const { service } = setup({
        searchResults: [
          conversation('title', { title: 'Checkout latency spike' }),
          conversation('summary', { metadata: { summary: 'The CHECKOUT service failed' } }),
          conversation('verdict', { metadata: { verdict: 'checkout deploy' } }),
          conversation('none', { title: 'Unrelated' }),
        ],
      });

      const { results } = await service.list(request, parseQuery({ query: 'checkout' }));

      expect(results.map(({ id }) => id).sort()).toEqual(['summary', 'title', 'verdict']);
    });

    it('returns the assignees, leaving them out when nobody is assigned', async () => {
      const { service } = setup({
        searchResults: [
          conversation('assigned', {
            metadata: { status: 'open', assignees: ['uid-1', '', 'uid-2'] },
            updated_at: '2026-01-03T00:00:00.000Z',
          }),
          conversation('cleared', {
            metadata: { status: 'open', assignees: [] },
            updated_at: '2026-01-02T00:00:00.000Z',
          }),
          conversation('never'),
        ],
      });

      const { results } = await service.list(request, parseQuery());

      expect(results.map(({ id, metadata }) => ({ id, metadata }))).toEqual([
        { id: 'assigned', metadata: { status: 'open', assignees: ['uid-1', 'uid-2'] } },
        { id: 'cleared', metadata: { status: 'open' } },
        { id: 'never', metadata: { status: 'open' } },
      ]);
    });

    it('reports a title Agent Builder has not generated yet and never matches text against it', async () => {
      const { service } = setup({
        searchResults: [
          conversation('pending', { title: DEFAULT_CONVERSATION_TITLE }),
          conversation('titled', { title: 'Conversation pool exhausted' }),
        ],
      });

      const { results } = await service.list(request, parseQuery());
      expect(
        results
          .map(({ id, title_pending: titlePending }) => ({ id, titlePending }))
          .sort((a, b) => a.id.localeCompare(b.id))
      ).toEqual([
        { id: 'pending', titlePending: true },
        { id: 'titled', titlePending: false },
      ]);

      const matched = await service.list(request, parseQuery({ query: 'conversation' }));
      expect(matched.results.map(({ id }) => id)).toEqual(['titled']);
    });

    it('hides a removed document with one attachment lookup instead of reading the conversation', async () => {
      const { service, client } = setup({
        searchResults: [
          conversation('attached', {
            attachments: [{ id: 'doc-attached-alert-1', type: 'investigation_subject' }],
          }),
          conversation('removed'),
          conversation('running'),
        ],
        subjects: [
          subject('attached', 'alert-1'),
          subject('removed', 'alert-1'),
          subject('running', 'alert-1'),
        ],
        // The search by attachment id finds the removed one; the running turn never attached.
        attachmentHolders: [conversation('removed')],
      });

      const { results } = await service.list(request, parseQuery());

      expect(client.get).not.toHaveBeenCalled();
      const lookups = client.search.mock.calls
        .map(([{ filter }]) => toKqlExpression(filter as KueryNode))
        .filter((kql) => kql.includes('attachment_id'));
      expect(lookups).toHaveLength(1);
      expect(lookups[0]).toContain('doc-removed-alert-1');
      expect(lookups[0]).toContain('doc-running-alert-1');
      expect(lookups[0]).not.toContain('doc-attached-alert-1');
      const byId = new Map(results.map((result) => [result.id, result]));
      expect(byId.get('attached')?.subjects).toHaveLength(1);
      expect(byId.get('removed')?.subjects).toEqual([]);
      expect(byId.get('running')?.subjects).toHaveLength(1);
    });

    it('keeps a document whose attachment became active after the list read', async () => {
      const { service } = setup({
        searchResults: [conversation('ended')],
        impacts: [impact('ended')],
        attachmentHolders: [
          conversation('ended', {
            attachments: [{ id: 'impact-ended', type: 'investigation_impact' }],
          }),
        ],
      });

      const { results } = await service.list(request, parseQuery());

      expect(results[0].impact).toBeDefined();
    });

    it('reads the conversation in full only when several of its documents are unconfirmed', async () => {
      const { service, client } = setup({
        searchResults: [conversation('mixed')],
        subjects: [subject('mixed', 'alert-1'), subject('mixed', 'alert-2')],
        attachmentHolders: [conversation('mixed')],
      });
      client.get.mockResolvedValue({
        ...conversation('mixed'),
        attachments: [{ id: 'doc-mixed-alert-1', active: false }],
      });

      const { results } = await service.list(request, parseQuery());

      expect(client.get).toHaveBeenCalledWith('mixed');
      expect(results[0].subjects.map(({ id }) => id)).toEqual(['alert-2']);
    });

    it('does not look up attachments when every document is attached', async () => {
      const { service, client } = setup({
        searchResults: [
          conversation('attached', {
            attachments: [{ id: 'impact-attached', type: 'investigation_impact' }],
          }),
        ],
        impacts: [impact('attached')],
      });

      await service.list(request, parseQuery());

      expect(client.search).toHaveBeenCalledTimes(1);
      expect(client.get).not.toHaveBeenCalled();
    });
  });

  describe('severityCounts', () => {
    it('counts the filtered investigations per severity, zero-filled', async () => {
      const { service, inProgress } = setup({
        searchResults: [
          conversation('a', { metadata: { severity: 'high' } }),
          conversation('b', { metadata: { severity: 'high' } }),
          conversation('c', { metadata: { severity: 'low' } }),
          conversation('d'),
        ],
      });

      await expect(service.severityCounts(request, {})).resolves.toEqual({
        low: 1,
        medium: 0,
        high: 2,
        critical: 0,
      });
      expect(inProgress.findInProgressIds).not.toHaveBeenCalled();
    });

    it('leaves the investigations in progress out of the counts for in_progress=false', async () => {
      const { service } = setup({
        searchResults: [
          conversation('busy', { metadata: { severity: 'high' } }),
          conversation('idle', { metadata: { severity: 'high' } }),
        ],
        inProgressIds: ['busy'],
      });

      await expect(service.severityCounts(request, { in_progress: false })).resolves.toEqual({
        low: 0,
        medium: 0,
        high: 1,
        critical: 0,
      });
    });
  });

  describe('findOpenBySubjects', () => {
    it('returns open investigations holding a visible matching subject, most recently updated first', async () => {
      const { service, subjectsService } = setup({
        bulkGetResults: [
          conversation('old', {
            updated_at: '2026-01-01T00:00:00.000Z',
            attachments: [{ id: 'doc-old-alert-1', type: 'investigation_subject' }],
          }),
          conversation('new', {
            updated_at: '2026-01-05T00:00:00.000Z',
            attachments: [{ id: 'doc-new-alert-1', type: 'investigation_subject' }],
          }),
          conversation('closed', { metadata: { status: 'closed' } }),
          conversation('removed'),
        ],
        subjects: [
          subject('old', 'alert-1'),
          subject('new', 'alert-1'),
          subject('closed', 'alert-1'),
          subject('removed', 'alert-1'),
        ],
        attachmentHolders: [conversation('removed')],
      });
      subjectsService.findConversationIdsBySubjects.mockResolvedValue([
        'old',
        'new',
        'closed',
        'removed',
      ]);

      const found = await service.findOpenBySubjects(request, [{ type: 'alert', id: 'alert-1' }]);

      expect(found.map(({ id }) => id)).toEqual(['new', 'old']);
    });
  });

  describe('with the subject index', () => {
    /** The real subjects service over in-memory storage, so the index queries run for real. */
    const setupWithSubjectIndex = (
      conversations: ConversationWithoutRoundsWithPermissions[],
      attachmentHolders: ConversationWithoutRoundsWithPermissions[] = []
    ) => {
      const storage = createInMemoryStorage<SubjectDocument>();
      const subjectsService = new SubjectsService({
        documents: subjectAttachment.createServiceFromStorage(storage),
        claims: new SubjectClaimsService({
          storage: createInMemoryStorage<SubjectClaimDocument>(),
        }),
      });
      const seed = (
        conversationId: string,
        type: InvestigationSubject['subjectType'],
        id: string,
        spaceId = SPACE_ID
      ) => {
        const docId = subjectDocumentId(spaceId, conversationId, { type, id });
        storage.put(docId, {
          spaceId,
          conversationId,
          subjectType: type,
          subjectId: id,
          createdAt: '2026-01-01T00:00:00.000Z',
        });
        return docId;
      };
      const base = setup({ bulkGetResults: conversations, attachmentHolders });
      const service = new InvestigationsQueryService({
        getConversationClient: async () => base.client as unknown as ConversationPublicClient,
        getSpaceId: () => SPACE_ID,
        getImpactService: () =>
          ({
            listByConversationIds: jest.fn().mockResolvedValue([]),
            getDocumentService: () => ({ searchConversationIds: jest.fn() }),
          }) as unknown as ImpactService,
        getSubjectsService: () => subjectsService,
        getHypothesesService: () =>
          ({ findByConversationId: jest.fn() }) as unknown as HypothesesService,
        getProposals: () => undefined,
        inProgress: {
          findInProgressIds: jest.fn().mockResolvedValue(new Set()),
          findRunStatuses: jest.fn().mockResolvedValue(new Map()),
        } as unknown as InProgressResolver,
        logger: loggerMock.create(),
      });
      return { service, client: base.client, seed };
    };

    it('filters by subject id across subject types', async () => {
      const { service, seed } = setupWithSubjectIndex([
        conversation('a', { attachments: [] }),
        conversation('b'),
        conversation('c'),
      ]);
      seed('a', 'alert', 'alert-1');
      seed('b', 'manual', 'alert-1');
      seed('c', 'alert', 'alert-2');

      const { results } = await service.list(request, parseQuery({ subject_id: 'alert-1' }));

      expect(results.map(({ id }) => id).sort()).toEqual(['a', 'b']);
      expect(results.find(({ id }) => id === 'a')?.subjects).toEqual([
        { type: 'alert', id: 'alert-1', created_at: '2026-01-01T00:00:00.000Z' },
      ]);
    });

    it('filters by subject type and id together', async () => {
      const { service, seed } = setupWithSubjectIndex([conversation('a'), conversation('b')]);
      seed('a', 'alert', 'alert-1');
      seed('b', 'manual', 'alert-1');

      const { results } = await service.list(
        request,
        parseQuery({ subject_type: 'manual', subject_id: ['alert-1', 'other'] })
      );

      expect(results.map(({ id }) => id)).toEqual(['b']);
    });

    it('filters by subject type alone', async () => {
      const { service, seed } = setupWithSubjectIndex([conversation('a'), conversation('b')]);
      seed('a', 'slack_thread', 'team:T/channel:C/thread:1');
      seed('b', 'alert', 'alert-1');

      const { results } = await service.list(request, parseQuery({ subject_type: 'slack_thread' }));

      expect(results.map(({ id }) => id)).toEqual(['a']);
    });

    it('ignores subjects recorded in another space', async () => {
      const { service, seed, client } = setupWithSubjectIndex([conversation('a')]);
      seed('a', 'alert', 'alert-1', 'other-space');

      const { results } = await service.list(request, parseQuery({ subject_id: 'alert-1' }));

      expect(results).toEqual([]);
      expect(client.bulkGet).not.toHaveBeenCalled();
    });

    it('finds the open investigations holding a subject, most recently updated first', async () => {
      const { service, seed } = setupWithSubjectIndex([
        conversation('old', { updated_at: '2026-01-01T00:00:00.000Z' }),
        conversation('new', { updated_at: '2026-01-03T00:00:00.000Z' }),
        conversation('closed', { metadata: { status: 'closed' } }),
        conversation('unrelated'),
      ]);
      const oldDoc = seed('old', 'alert', 'alert-1');
      const newDoc = seed('new', 'significant_event', 'event-1');
      seed('closed', 'alert', 'alert-1');
      seed('unrelated', 'alert', 'alert-9');

      const found = await service.findOpenBySubjects(request, [
        { type: 'alert', id: 'alert-1' },
        { type: 'significant_event', id: 'event-1' },
      ]);

      expect(found.map(({ id }) => id)).toEqual(['new', 'old']);
      expect(oldDoc).not.toBe(newDoc);
    });

    it('does not match an investigation whose subject attachment the user removed', async () => {
      const { service, seed, client } = setupWithSubjectIndex(
        [conversation('removed')],
        [conversation('removed')]
      );
      seed('removed', 'alert', 'alert-1');

      await expect(
        service.findOpenBySubjects(request, [{ type: 'alert', id: 'alert-1' }])
      ).resolves.toEqual([]);
      expect(client.get).not.toHaveBeenCalled();
    });
  });
});
