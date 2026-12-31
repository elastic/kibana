/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { accepts, API_URL, gqlErrors, ok, page, post, run, sent } from './test_helpers';

const UPDATE_ISSUE =
  'mutation UpdateIssue($input: UpdateIssueInput!) { updateIssue(input: $input) { issue { id status resolutionReason resolutionNote dueAt updatedAt } } }';

describe('Wiz issue actions', () => {
  beforeEach(() => {
    post.mockReset();
  });

  describe('listIssues', () => {
    it('sends the default page size and no filter, and returns the page as received', async () => {
      const issuesV2 = page([{ id: 'issue-1' }]);
      post.mockResolvedValueOnce(ok({ issuesV2 }));
      await expect(run('listIssues', {})).resolves.toEqual(issuesV2);
      const { url, query, variables } = sent();
      expect(url).toBe(API_URL);
      expect(query).toContain('issuesV2(filterBy: $filterBy, first: $first, after: $after)');
      expect(variables).toEqual({ filterBy: {}, first: 25 });
    });

    it('sends every filter where Wiz expects it', async () => {
      post.mockResolvedValueOnce(ok({ issuesV2: page([]) }));
      await run('listIssues', {
        severity: ['CRITICAL', 'HIGH'],
        status: ['OPEN'],
        projectIds: ['project-1'],
        types: ['TOXIC_COMBINATION'],
        resourceId: 'entity-1',
        first: 100,
        after: 'cursor-2',
      });
      expect(sent().variables).toEqual({
        filterBy: {
          severity: ['CRITICAL', 'HIGH'],
          status: ['OPEN'],
          project: ['project-1'],
          type: ['TOXIC_COMBINATION'],
          relatedEntity: { ids: ['entity-1'] },
        },
        first: 100,
        after: 'cursor-2',
      });
    });

    it('rejects values outside the limits', () => {
      expect(accepts('listIssues', { first: 0 })).toBe(false);
      expect(accepts('listIssues', { first: 101 })).toBe(false);
      expect(accepts('listIssues', { severity: ['NONE'] })).toBe(false);
      expect(accepts('listIssues', { status: [] })).toBe(false);
      expect(accepts('listIssues', { resourceId: ' ' })).toBe(false);
      expect(accepts('listIssues', { projectIds: Array(50).fill('project-1') })).toBe(true);
      expect(accepts('listIssues', { projectIds: Array(51).fill('project-1') })).toBe(false);
      expect(accepts('listIssues', { project: ['project-1'] })).toBe(false);
    });
  });

  describe('getIssue', () => {
    it('reads one issue with its evidence and rule guidance', async () => {
      const issue = { id: 'issue-1', evidenceRecords: { nodes: [] } };
      post.mockResolvedValueOnce(ok({ issue }));
      await expect(run('getIssue', { issueId: 'issue-1' })).resolves.toEqual({ issue });
      const { query, variables } = sent();
      expect(variables).toEqual({ id: 'issue-1' });
      expect(query).toContain('query GetIssue($id: ID!) { issue(id: $id) {');
      expect(query).toContain('evidenceRecords(first: 20)');
      expect(query).toContain('resolutionRecommendation');
    });
  });

  describe('changes to an issue', () => {
    it.each([
      ['setIssueInProgress', {}, { status: 'IN_PROGRESS' }],
      ['reopenIssue', {}, { status: 'OPEN' }],
      [
        'resolveIssue',
        { resolutionReason: 'ISSUE_FIXED' },
        { status: 'RESOLVED', resolutionReason: 'ISSUE_FIXED' },
      ],
      [
        'resolveIssue',
        { resolutionReason: 'NOT_MALICIOUS_THREAT', resolutionNote: 'Known admin' },
        {
          status: 'RESOLVED',
          resolutionReason: 'NOT_MALICIOUS_THREAT',
          resolutionNote: 'Known admin',
        },
      ],
      [
        'rejectIssue',
        { resolutionReason: 'WONT_FIX' },
        { status: 'REJECTED', resolutionReason: 'WONT_FIX' },
      ],
      [
        'rejectIssue',
        {
          resolutionReason: 'EXCEPTION',
          resolutionNote: 'Accepted until the migration',
          expiresAt: '2027-01-31T00:00:00Z',
        },
        {
          status: 'REJECTED',
          resolutionReason: 'EXCEPTION',
          resolutionNote: 'Accepted until the migration',
          rejectionExpiredAt: '2027-01-31T00:00:00Z',
        },
      ],
      ['setIssueDueDate', { dueAt: '2027-01-31T00:00:00Z' }, { dueAt: '2027-01-31T00:00:00Z' }],
    ])('%s with %j patches only %j', async (name, input, patch) => {
      const updateIssue = { issue: { id: 'issue-1' } };
      post.mockResolvedValueOnce(ok({ updateIssue }));
      await expect(run(name, { issueId: 'issue-1', ...input })).resolves.toEqual(updateIssue);
      expect(sent()).toEqual({
        url: API_URL,
        query: UPDATE_ISSUE,
        variables: { input: { id: 'issue-1', patch } },
      });
    });

    it('passes on the refusal of Wiz', async () => {
      post.mockResolvedValueOnce(gqlErrors(['issue type cannot be resolved']));
      await expect(
        run('resolveIssue', { issueId: 'issue-1', resolutionReason: 'ISSUE_FIXED' })
      ).rejects.toThrow('resolveIssue: issue type cannot be resolved');
    });

    it('needs a reason to resolve or reject, from the list of the action', () => {
      expect(accepts('resolveIssue', { issueId: 'issue-1' })).toBe(false);
      expect(accepts('rejectIssue', { issueId: 'issue-1' })).toBe(false);
      expect(accepts('rejectIssue', { issueId: 'issue-1', resolutionReason: 'ISSUE_FIXED' })).toBe(
        false
      );
    });

    it('takes a due date only with a time zone', () => {
      const accepted = (dueAt: string) => accepts('setIssueDueDate', { issueId: 'issue-1', dueAt });
      expect(accepted('2027-01-31T00:00:00+02:00')).toBe(true);
      expect(accepted('2027-01-31T00:00:00')).toBe(false);
    });

    it('rejects a blank id and an unknown field', () => {
      expect(accepts('setIssueInProgress', { issueId: ' ' })).toBe(false);
      expect(accepts('setIssueInProgress', { issueId: 'issue-1', assignee: 'me' })).toBe(false);
    });
  });

  describe('addIssueNote', () => {
    it('adds a comment to the issue', async () => {
      const createCommentThreadComment = { commentThread: { id: 'thread-1' } };
      post.mockResolvedValueOnce(ok({ createCommentThreadComment }));
      await expect(
        run('addIssueNote', { issueId: 'issue-1', note: 'Host isolated' })
      ).resolves.toEqual({ commentThread: { id: 'thread-1' } });
      expect(sent()).toEqual({
        url: API_URL,
        query:
          'mutation AddComment($input: AddCommentInput!) { createCommentThreadComment(input: $input) { commentThread { id } } }',
        variables: {
          input: { subjectType: 'ISSUE', subjectId: 'issue-1', body: 'Host isolated' },
        },
      });
    });

    it('takes a note of up to 1,400 characters', () => {
      const accepted = (length: number) =>
        accepts('addIssueNote', { issueId: 'issue-1', note: 'a'.repeat(length) });
      expect(accepted(1400)).toBe(true);
      expect(accepted(1401)).toBe(false);
    });
  });
});
