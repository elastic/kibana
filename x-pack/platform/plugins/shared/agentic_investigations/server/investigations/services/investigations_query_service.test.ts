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
  proposals,
  attachmentHolders = [],
  now,
}: {
  searchResults?: ConversationWithoutRoundsWithPermissions[];
  bulkGetResults?: ConversationWithoutRoundsWithPermissions[];
  subjects?: InvestigationSubject[];
  impacts?: Impact[];
  hypotheses?: InvestigationHypotheses;
  inProgressIds?: string[];
  proposals?: ProposalsPluginStart;
  /** What a search by attachment id returns: conversations that hold such an attachment. */
  attachmentHolders?: ConversationWithoutRoundsWithPermissions[];
  now?: () => number;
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
    now,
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

    it('rejects a conversation on another template as not an investigation', async () => {
      const { service, client } = setup();
      client.get.mockResolvedValue(conversation('conv-1', { template_id: 'escalation' }));

      await expect(service.get(request, 'conv-1')).rejects.toBeInstanceOf(WrongTemplateError);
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

    it('pushes tag filters into the search: any value per key, all keys', async () => {
      const { service, client } = setup({ searchResults: [] });

      await service.list(
        request,
        parseQuery({ tag: ['team:search', 'team:payments', 'service:checkout'] })
      );

      const filter = searchFilter(client);
      expect(filter).toContain('metadata.tags: team\\:search');
      expect(filter).toContain('metadata.tags: team\\:payments');
      expect(filter).toContain('metadata.tags: service\\:checkout');
    });

    it('filters by tags in memory: OR within a key, AND across keys', async () => {
      const { service } = setup({
        searchResults: [
          conversation('both', { metadata: { tags: ['team:search', 'service:checkout'] } }),
          conversation('team-only', { metadata: { tags: ['team:search'] } }),
          conversation('other-team', { metadata: { tags: ['team:payments', 'service:checkout'] } }),
          conversation('none'),
        ],
      });

      const { results } = await service.list(
        request,
        parseQuery({ tag: ['team:search', 'team:payments', 'service:checkout'] })
      );

      expect(results.map(({ id }) => id).sort()).toEqual(['both', 'other-team']);
    });

    it('filters by team, with none meaning no team, and by service case-insensitively', async () => {
      const { service, client } = setup({
        searchResults: [
          conversation('ops', { metadata: { team: 'opex-team', services: ['autoops'] } }),
          conversation('cp', {
            metadata: { team: 'control-plane-hosted', services: ['ingress-proxy'] },
          }),
          conversation('nobody'),
        ],
      });

      const byTeam = await service.list(request, parseQuery({ team: ['opex-team', 'none'] }));
      expect(byTeam.results.map(({ id }) => id).sort()).toEqual(['nobody', 'ops']);

      const byService = await service.list(request, parseQuery({ service: 'Ingress-Proxy' }));
      expect(byService.results.map(({ id }) => id)).toEqual(['cp']);
      expect(client.search).toHaveBeenCalled();
    });

    it('pushes a service filter into the search, lowercased', async () => {
      const { service, client } = setup({ searchResults: [] });

      await service.list(request, parseQuery({ service: 'Ingress-Proxy' }));

      expect(searchFilter(client)).toContain('metadata.services: ingress-proxy');
    });

    it('lists an investigation under a team that is responsible, affected or only suggested', async () => {
      const { service, client } = setup({
        searchResults: [
          conversation('owned', { metadata: { team: 'opex-team' } }),
          conversation('affected', { metadata: { affected_teams: ['opex-team'] } }),
          conversation('suggested', { metadata: { suggested_owners: ['opex-team'] } }),
          conversation('team-suggested', { metadata: { team_suggestions: ['opex-team'] } }),
          conversation('removed', {
            metadata: { suggested_owners: ['opex-team'], removed_teams: ['opex-team'] },
          }),
          conversation('other', { metadata: { team: 'billing' } }),
        ],
      });

      const { results } = await service.list(request, parseQuery({ team: ['opex-team'] }));

      expect(results.map(({ id }) => id).sort()).toEqual([
        'affected',
        'owned',
        'suggested',
        'team-suggested',
      ]);
      // Those lists are not searchable fields, so the search is not narrowed by team.
      expect(searchFilter(client)).not.toContain('metadata.team');
    });

    it('does not narrow the search by team when the filter includes none', async () => {
      const { service, client } = setup({ searchResults: [] });

      await service.list(request, parseQuery({ team: ['opex-team', 'none'] }));

      expect(searchFilter(client)).not.toContain('metadata.team');
    });

    it('finds investigations with no tag for a key', async () => {
      const { service } = setup({
        searchResults: [
          conversation('tagged', { metadata: { tags: ['team:search'] } }),
          conversation('service-only', { metadata: { tags: ['service:checkout'] } }),
          conversation('none'),
        ],
      });

      const { results } = await service.list(request, parseQuery({ untagged_key: 'team' }));

      expect(results.map(({ id }) => id).sort()).toEqual(['none', 'service-only']);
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

      await service.list(request, parseQuery({ subject_id: 'alert-1', entity: 'checkout' }));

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
                    { term: { 'entities.id': 'checkout' } },
                    { term: { 'entities.name': 'checkout' } },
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

    it("returns every status with each row's flag from one in-progress lookup when neither filter is set", async () => {
      const { service, inProgress, client } = setup({
        searchResults: [
          conversation('busy', { updated_at: '2026-01-03T00:00:00.000Z' }),
          conversation('idle', { updated_at: '2026-01-02T00:00:00.000Z' }),
          conversation('done', {
            updated_at: '2026-01-01T00:00:00.000Z',
            metadata: { status: 'closed' },
          }),
        ],
        inProgressIds: ['busy'],
      });

      const response = await service.list(
        request,
        parseQuery({ sort_field: 'updated_at', per_page: 100 })
      );

      expect(inProgress.findInProgressIds).toHaveBeenCalledTimes(1);
      expect(client.search).toHaveBeenCalledWith(
        expect.objectContaining({ sort: { field: 'updated_at', order: 'desc' } })
      );
      expect(
        response.results.map(({ id, in_progress: busy, metadata }) => ({
          id,
          busy,
          status: metadata.status,
        }))
      ).toEqual([
        { id: 'busy', busy: true, status: 'open' },
        { id: 'idle', busy: false, status: 'open' },
        { id: 'done', busy: false, status: 'closed' },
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

  describe('teamCounts and serviceCounts', () => {
    it('count the owning teams, those without one, and the services', async () => {
      const { service } = setup({
        searchResults: [
          conversation('a', { metadata: { team: 'opex-team', services: ['autoops', 'analyzer'] } }),
          conversation('b', { metadata: { team: 'opex-team', services: ['autoops'] } }),
          conversation('c', { metadata: { team: 'inference-team', services: ['eis'] } }),
          conversation('d'),
          conversation('e', {
            metadata: { team: 'opex-team', affected_teams: ['opex-team', 'billing-team'] },
          }),
          conversation('f', { metadata: { affected_teams: ['billing-team'] } }),
          // As the header stores a hand-picked team: team, teams and team_roles together.
          conversation('g', {
            metadata: {
              team: 'control-plane-serverless',
              teams: ['control-plane-serverless', 'removed-team'],
              removed_teams: ['removed-team'],
              team_status: 'confirmed',
              team_set_by_person: true,
            },
          }),
        ],
      });

      // Affected teams count too; an investigation counts once per team, and is not "none".
      await expect(service.teamCounts(request, { team: ['inference-team'] })).resolves.toEqual({
        teams: [
          { team: 'opex-team', count: 3 },
          { team: 'billing-team', count: 2 },
          { team: 'control-plane-serverless', count: 1 },
          { team: 'inference-team', count: 1 },
        ],
        none: 1,
      });
      await expect(service.serviceCounts(request, {})).resolves.toEqual({
        services: [
          { service: 'autoops', count: 2 },
          { service: 'analyzer', count: 1 },
          { service: 'eis', count: 1 },
        ],
      });
    });

    it('counts suggested owners and team suggestions as involvement, not none', async () => {
      const { service } = setup({
        searchResults: [
          conversation('a', {
            metadata: {
              routing: 'owner_not_confirmed',
              suggested_owners: ['fulfillment'],
              services: ['shipping'],
            },
          }),
          conversation('b', {
            metadata: { team_suggestions: ['logistics'], services: ['cart'] },
          }),
          conversation('c'),
        ],
      });

      await expect(service.teamCounts(request, {})).resolves.toEqual({
        teams: [
          { team: 'fulfillment', count: 1 },
          { team: 'logistics', count: 1 },
        ],
        none: 1,
      });
    });
  });

  describe('tagCounts', () => {
    it('counts the tags of the filtered investigations, ignoring the tag filters', async () => {
      const { service } = setup({
        searchResults: [
          conversation('a', { metadata: { tags: ['team:search', 'service:checkout'] } }),
          conversation('b', { metadata: { tags: ['team:search'] } }),
          conversation('c', { metadata: { tags: ['team:payments'] } }),
          conversation('none'),
        ],
      });

      await expect(service.tagCounts(request, { tag: ['team:payments'] })).resolves.toEqual({
        tags: [
          { tag: 'service:checkout', count: 1 },
          { tag: 'team:payments', count: 1 },
          { tag: 'team:search', count: 2 },
        ],
        truncated: false,
      });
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

describe('InvestigationsQueryService candidate cache', () => {
  const asUser = (token: string) =>
    httpServerMock.createKibanaRequest({ headers: { authorization: `ApiKey ${token}` } });
  const open = () => parseQuery({ per_page: 10 });

  it('shares one scan between concurrent calls and between list and the team counts', async () => {
    const clock = { t: 0 };
    const { service, client } = setup({
      searchResults: [conversation('c1', { metadata: { status: 'open', team: 'sre' } })],
      now: () => clock.t,
    });
    const user = asUser('a');
    const query = parseQuery({ sort_field: 'updated_at', sort_order: 'desc' });

    const [list, teams, services] = await Promise.all([
      service.list(user, query),
      service.teamCounts(user, query),
      service.serviceCounts(user, query),
    ]);

    expect(client.search).toHaveBeenCalledTimes(1);
    expect(list.results).toHaveLength(1);
    expect(teams.teams.length + teams.none).toBeGreaterThan(0);
    expect(services.services).toEqual([]);
  });

  it('scans again once the TTL has passed', async () => {
    const clock = { t: 0 };
    const { service, client } = setup({
      searchResults: [conversation('c1')],
      now: () => clock.t,
    });
    const user = asUser('a');

    await service.list(user, open());
    clock.t = 9_999;
    await service.list(user, open());
    expect(client.search).toHaveBeenCalledTimes(1);

    clock.t = 10_000;
    await service.list(user, open());
    expect(client.search).toHaveBeenCalledTimes(2);
  });

  it('does not share a scan between users', async () => {
    const { service, client } = setup({ searchResults: [conversation('c1')], now: () => 0 });

    await service.list(asUser('a'), open());
    await service.list(asUser('b'), open());
    expect(client.search).toHaveBeenCalledTimes(2);
  });

  it('does not cache a request without credentials', async () => {
    const { service, client } = setup({ searchResults: [conversation('c1')], now: () => 0 });

    await service.list(request, open());
    await service.list(request, open());
    expect(client.search).toHaveBeenCalledTimes(2);
  });

  it('does not share a scan between different filters', async () => {
    const { service, client } = setup({ searchResults: [conversation('c1')], now: () => 0 });
    const user = asUser('a');

    await service.list(user, parseQuery({ status: 'open' }));
    await service.list(user, parseQuery({ status: 'closed' }));
    expect(client.search).toHaveBeenCalledTimes(2);
  });

  it('scans again after invalidateCandidates', async () => {
    const { service, client } = setup({ searchResults: [conversation('c1')], now: () => 0 });
    const user = asUser('a');

    await service.list(user, open());
    service.invalidateCandidates();
    await service.list(user, open());
    expect(client.search).toHaveBeenCalledTimes(2);
  });

  it('does not keep a failed scan', async () => {
    const { service, client } = setup({ searchResults: [conversation('c1')], now: () => 0 });
    const user = asUser('a');
    client.search.mockRejectedValueOnce(new Error('boom'));

    await expect(service.list(user, open())).rejects.toThrow('boom');
    await expect(service.list(user, open())).resolves.toBeDefined();
  });

  it('keeps at most 50 scans, evicting the oldest', async () => {
    const { service, client } = setup({ searchResults: [conversation('c1')], now: () => 0 });

    for (let i = 0; i < 51; i++) {
      await service.list(asUser(`u${i}`), open());
    }
    expect(client.search).toHaveBeenCalledTimes(51);
    await service.list(asUser('u50'), open());
    expect(client.search).toHaveBeenCalledTimes(51);
    await service.list(asUser('u0'), open());
    expect(client.search).toHaveBeenCalledTimes(52);
  });
});
