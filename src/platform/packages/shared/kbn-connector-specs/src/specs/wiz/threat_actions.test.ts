/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { accepts, ok, page, post, run, sent } from './test_helpers';

describe('Wiz threat actions', () => {
  beforeEach(() => {
    post.mockReset();
  });

  describe('listThreats', () => {
    it('reads only threat detections', async () => {
      const issuesV2 = page([{ id: 'threat-1', type: 'THREAT_DETECTION' }]);
      post.mockResolvedValueOnce(ok({ issuesV2 }));
      await expect(run('listThreats', {})).resolves.toEqual(issuesV2);
      const { query, variables } = sent();
      expect(query).toContain('filterScope: $filterScope');
      expect(variables).toEqual({
        filterBy: { type: ['THREAT_DETECTION'] },
        filterScope: 'ALL_ISSUE_DETECTIONS',
        first: 25,
      });
    });

    it('sends every filter where Wiz expects it', async () => {
      post.mockResolvedValueOnce(ok({ issuesV2: page([]) }));
      await run('listThreats', {
        severity: ['HIGH'],
        status: ['OPEN', 'IN_PROGRESS'],
        projectIds: ['project-1'],
        cloudAccountIds: ['account-1'],
        resourceId: 'resource-1',
        createdAfter: '2026-12-01T00:00:00Z',
        first: 10,
        after: 'cursor-2',
      });
      expect(sent().variables).toEqual({
        filterBy: {
          type: ['THREAT_DETECTION'],
          severity: ['HIGH'],
          status: ['OPEN', 'IN_PROGRESS'],
          project: ['project-1'],
          cloudAccountOrCloudOrganizationId: ['account-1'],
          threatResource: { ids: ['resource-1'] },
          createdAt: { after: '2026-12-01T00:00:00Z' },
        },
        filterScope: 'ALL_ISSUE_DETECTIONS',
        first: 10,
        after: 'cursor-2',
      });
    });

    it('has no type filter', () => {
      expect(accepts('listThreats', { types: ['THREAT_DETECTION'] })).toBe(false);
    });
  });

  describe('getThreat', () => {
    it('reads the actors, resources and main detection of one threat', async () => {
      const issue = { id: 'threat-1', threatDetectionDetails: { actorsTotalCount: 1 } };
      post.mockResolvedValueOnce(ok({ issue }));
      await expect(run('getThreat', { threatId: 'threat-1' })).resolves.toEqual({ issue });
      const { query, variables } = sent();
      expect(variables).toEqual({ id: 'threat-1' });
      expect(query).toContain('threatDetectionDetails { actorsTotalCount actors {');
      expect(query).toContain('mainDetection {');
    });
  });

  it.each([
    ['setThreatInProgress', {}, { status: 'IN_PROGRESS' }],
    ['reopenThreat', {}, { status: 'OPEN' }],
    ['resolveThreat', {}, { status: 'RESOLVED' }],
    [
      'resolveThreat',
      { resolutionReason: 'MALICIOUS_THREAT', resolutionNote: 'Host rebuilt' },
      {
        status: 'RESOLVED',
        resolutionReason: 'MALICIOUS_THREAT',
        resolutionNote: 'Host rebuilt',
      },
    ],
  ])('%s with %j patches only %j', async (name, input, patch) => {
    const updateIssue = { issue: { id: 'threat-1' } };
    post.mockResolvedValueOnce(ok({ updateIssue }));
    await expect(run(name, { threatId: 'threat-1', ...input })).resolves.toEqual(updateIssue);
    const { query, variables } = sent();
    expect(query).toContain('updateIssue(input: $input)');
    expect(variables).toEqual({ input: { id: 'threat-1', patch } });
  });

  it('resolveThreat takes only threat verdicts as a reason', () => {
    const accepted = (resolutionReason: string) =>
      accepts('resolveThreat', { threatId: 'threat-1', resolutionReason });
    expect(accepted('INCONCLUSIVE_THREAT')).toBe(true);
    expect(accepted('ISSUE_FIXED')).toBe(false);
  });

  it('addThreatComment adds a comment to the threat', async () => {
    const createCommentThreadComment = { commentThread: { id: 'thread-1' } };
    post.mockResolvedValueOnce(ok({ createCommentThreadComment }));
    await expect(
      run('addThreatComment', { threatId: 'threat-1', comment: 'Contained' })
    ).resolves.toEqual({ commentThread: { id: 'thread-1' } });
    expect(sent().variables).toEqual({
      input: { subjectType: 'ISSUE', subjectId: 'threat-1', body: 'Contained' },
    });
  });
});
