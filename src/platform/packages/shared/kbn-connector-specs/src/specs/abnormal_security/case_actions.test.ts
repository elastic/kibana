/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ACTION_ID, API, httpError, mockClient, parse, REPEAT, run } from './test_helpers';

describe('case actions', () => {
  it('listCases pages with a lastModifiedTime filter', async () => {
    const page = { cases: [{ caseId: '1234' }], pageNumber: 1, nextPageNumber: 2 };
    mockClient.get.mockResolvedValueOnce({ data: page });
    const input = { filter: 'lastModifiedTime gte 2026-11-01T00:00:00Z', pageSize: 50 };
    await expect(run('listCases', input)).resolves.toEqual(page);
    expect(mockClient.get).toHaveBeenCalledWith(`${API}/cases`, { params: input, ...REPEAT });
  });

  it('listCases throws the 403 of a tenant without the Account Takeover license', async () => {
    mockClient.get.mockRejectedValueOnce(httpError(403));
    await expect(run('listCases', {})).rejects.toThrow('status code 403');
  });

  it.each([
    ['getCase', `${API}/cases/1234`],
    ['getCaseAnalysis', `${API}/cases/1234/analysis`],
  ])('%s reads the case path', async (name, url) => {
    mockClient.get.mockResolvedValueOnce({ data: { caseId: '1234' } });
    await expect(run(name, { caseId: ' 1234 ' })).resolves.toEqual({ caseId: '1234' });
    expect(mockClient.get).toHaveBeenCalledWith(url, {});
  });

  it('getCase encodes the case ID and rejects a dot segment or a blank ID', async () => {
    mockClient.get.mockResolvedValueOnce({ data: {} });
    await run('getCase', { caseId: 'a/b?c' });
    expect(mockClient.get).toHaveBeenCalledWith(`${API}/cases/a%2Fb%3Fc`, {});
    expect(parse('getCase', { caseId: '..' }).success).toBe(false);
    expect(parse('getCase', { caseId: '   ' }).success).toBe(false);
  });

  it('updateCaseStatus resolves a case with a verdict and a comment', async () => {
    const accepted = { actionId: ACTION_ID, statusUrl: `${API}/cases/1234/actions/${ACTION_ID}` };
    mockClient.post.mockResolvedValueOnce({ status: 202, data: accepted });
    await expect(
      run('updateCaseStatus', {
        caseId: '1234',
        action: 'acknowledge_resolved',
        resolutionStatus: 'FALSE_POSITIVE',
        comment: 'Benign sign-in',
      })
    ).resolves.toEqual(accepted);
    expect(mockClient.post).toHaveBeenCalledWith(`${API}/cases/1234`, {
      action: 'acknowledge_resolved',
      resolution_status: 'FALSE_POSITIVE',
      comment: 'Benign sign-in',
    });
  });

  it('updateCaseStatus sends only the action for another status', async () => {
    mockClient.post.mockResolvedValueOnce({ status: 202, data: {} });
    await run('updateCaseStatus', { caseId: '1234', action: 'remediated_externally' });
    expect(mockClient.post).toHaveBeenCalledWith(`${API}/cases/1234`, {
      action: 'remediated_externally',
    });
  });

  it('updateCaseStatus refuses a verdict or comment without acknowledge_resolved', () => {
    const result = parse('updateCaseStatus', {
      caseId: '1234',
      action: 'acknowledge_in_progress',
      comment: 'x',
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].message).toBe(
      'updateCaseStatus: resolutionStatus and comment are only valid with action acknowledge_resolved'
    );
    expect(parse('updateCaseStatus', { caseId: '1234', action: 'resolve' }).success).toBe(false);
  });

  it('getCaseActionStatus reads the action of the case', async () => {
    mockClient.get.mockResolvedValueOnce({ data: { status: 'in_progress' } });
    await expect(
      run('getCaseActionStatus', { caseId: '1234', actionId: ACTION_ID })
    ).resolves.toEqual({ status: 'in_progress' });
    expect(mockClient.get).toHaveBeenCalledWith(`${API}/cases/1234/actions/${ACTION_ID}`, {});
  });

  it.each([
    ['listCases', { filter: 'x'.repeat(513) }],
    ['listCases', { pageNumber: 100001 }],
    ['getCase', {}],
    ['getCaseAnalysis', { caseId: 'x'.repeat(129) }],
    ['updateCaseStatus', { action: 'action_required' }],
    [
      'updateCaseStatus',
      { caseId: '1234', action: 'acknowledge_resolved', comment: 'x'.repeat(4001) },
    ],
    ['getCaseActionStatus', { caseId: '1234', actionId: 'not-a-uuid' }],
  ])('%s rejects invalid input case %#', (name, input) => {
    expect(parse(name, input).success).toBe(false);
  });
});
