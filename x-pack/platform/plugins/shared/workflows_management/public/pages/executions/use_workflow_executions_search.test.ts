/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook, waitFor } from '@testing-library/react';
import type { Filter } from '@kbn/es-query';
import type { ExecutionRunAsMode } from '@kbn/workflows';
import { useWorkflowsApi } from '@kbn/workflows-ui';
import { createMockWorkflowApi, type MockWorkflowApi } from '@kbn/workflows-ui/mocks';
import { useWorkflowExecutionsSearch } from './use_workflow_executions_search';
import { createQueryClientWrapper, createTestQueryClient } from '../../shared/test_utils';

jest.mock('@kbn/workflows-ui', () => ({
  useWorkflowsApi: jest.fn(),
}));

const mockUseWorkflowsApi = useWorkflowsApi as jest.MockedFunction<typeof useWorkflowsApi>;

const phraseFilter = (key: string, query: string, negate = false): Filter => ({
  meta: { type: 'phrase', key, negate, disabled: false, params: { query } },
});

const existsFilter = (key: string): Filter => ({
  meta: { type: 'exists', key, negate: false, disabled: false },
});

const rangeFilter = (key: string, params: { gte?: string; lt?: string }): Filter => ({
  meta: { type: 'range', key, negate: false, disabled: false, params },
});

describe('useWorkflowExecutionsSearch', () => {
  let mockWorkflowApi: MockWorkflowApi;

  const renderSearchHook = async (filters: Filter[], runAsMode?: ExecutionRunAsMode) => {
    const queryClient = createTestQueryClient();
    const { result } = renderHook(
      () =>
        useWorkflowExecutionsSearch({
          query: { query: '', language: 'kuery' },
          filters,
          runAsMode,
          timeRange: { from: 'now-15m', to: 'now' },
          spaceId: 'default',
          pageIndex: 0,
          pageSize: 25,
          sort: [['startedAt', 'desc']],
        }),
      { wrapper: createQueryClientWrapper(queryClient) }
    );
    await waitFor(() => expect(mockWorkflowApi.searchExecutions).toHaveBeenCalled());
    await waitFor(() => expect(result.current.isFetching).toBe(false));
    return mockWorkflowApi.searchExecutions.mock.calls[0][0];
  };

  beforeEach(() => {
    mockWorkflowApi = createMockWorkflowApi();
    mockWorkflowApi.searchExecutions.mockResolvedValue({
      results: [],
      page: 1,
      size: 25,
      total: 0,
    });
    mockUseWorkflowsApi.mockReturnValue(mockWorkflowApi);
  });

  it('combines a run profile and mode without treating the profile as the starter', async () => {
    const params = await renderSearchHook([
      phraseFilter('effectiveIdentity.profileUid', 'u_alice'),
      phraseFilter('effectiveIdentity.mode', 'initiator'),
    ]);
    expect(params?.executedBy).toBeUndefined();
    expect(params?.kql).toBe(
      '(effectiveIdentity.profileUid: u_alice) and (effectiveIdentity.mode: initiator)'
    );
  });

  it('sends runAsMode as a structured param including service accounts', async () => {
    const params = await renderSearchHook([], 'service_account');

    expect(params?.runAsMode).toBe('service_account');
    expect(params?.kql).toBeUndefined();
  });

  it('sends a phrase filter on a non-structured field as KQL', async () => {
    const params = await renderSearchHook([phraseFilter('workflowId', 'abc')]);

    expect(params?.kql).toBe('(workflowId: abc)');
  });

  it('sends a negated phrase filter on a non-structured field as NOT KQL', async () => {
    const params = await renderSearchHook([phraseFilter('workflowId', 'abc', true)]);

    expect(params?.kql).toBe('(NOT workflowId: abc)');
  });

  it('sends a status phrase filter as the structured statuses param', async () => {
    const params = await renderSearchHook([phraseFilter('status', 'failed')]);

    expect(params?.statuses).toEqual(['failed']);
    expect(params?.kql).toBeUndefined();
  });

  it('sends a negated status filter as NOT KQL and not as structured statuses', async () => {
    const params = await renderSearchHook([phraseFilter('status', 'failed', true)]);

    expect(params?.statuses).toBeUndefined();
    expect(params?.kql).toBe('(NOT status: failed)');
  });

  it('sends a negated executedBy filter as NOT KQL and not as structured executedBy', async () => {
    const params = await renderSearchHook([phraseFilter('executedBy', 'elastic', true)]);

    expect(params?.executedBy).toBeUndefined();
    expect(params?.kql).toBe('(NOT executedBy: elastic)');
  });

  it('sends a "Triggered by" display-name filter as KQL on executedByUser.name', async () => {
    const params = await renderSearchHook([phraseFilter('executedByUser.name', 'Jane Doe')]);

    expect(params?.executedBy).toBeUndefined();
    expect(params?.kql).toBe('(executedByUser.name: "Jane Doe")');
  });

  it('sends a status exists filter as KQL and not as structured statuses', async () => {
    const params = await renderSearchHook([existsFilter('status')]);

    expect(params?.statuses).toBeUndefined();
    expect(params?.kql).toBe('(status: *)');
  });

  it('sends an executedBy exists filter as KQL and not as structured executedBy', async () => {
    const params = await renderSearchHook([existsFilter('executedBy')]);

    expect(params?.executedBy).toBeUndefined();
    expect(params?.kql).toBe('(executedBy: *)');
  });

  it('sends a status range filter as KQL and not as structured statuses', async () => {
    const params = await renderSearchHook([
      rangeFilter('status', { gte: '2020-01-01', lt: '2020-01-02' }),
    ]);

    expect(params?.statuses).toBeUndefined();
    expect(params?.kql).toBe('(status >= 2020-01-01 and status < 2020-01-02)');
  });

  it('sends an executedBy range filter as KQL and not as structured executedBy', async () => {
    const params = await renderSearchHook([
      rangeFilter('executedBy', { gte: '2020-01-01', lt: '2020-01-02' }),
    ]);

    expect(params?.executedBy).toBeUndefined();
    expect(params?.kql).toBe('(executedBy >= 2020-01-01 and executedBy < 2020-01-02)');
  });

  it('sends an options-list status filter without meta.type as structured statuses', async () => {
    const filter = {
      meta: { key: 'status', negate: false, disabled: false },
      query: { match_phrase: { status: 'failed' } },
    } as Filter;
    const params = await renderSearchHook([filter]);

    expect(params?.statuses).toEqual(['failed']);
    expect(params?.kql).toBeUndefined();
  });
});
