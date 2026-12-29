/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';

import {
  sendGetAgentsForRq as mockedSendGetAgentsForRq,
  useAgentListOverview,
  useStartServices,
} from '../../../../hooks';

import { ExperimentalFeaturesService } from '../../../../services';
import { createFleetTestRendererMock } from '../../../../../../mock';

import { FLEET_PAGE_SIZE_OPTIONS } from '../../../../constants';

import { useSessionAgentListState } from './use_session_agent_list_state';
import { useFetchAgentsData } from './use_fetch_agents_data';

jest.mock('../../../../../../services/experimental_features');
const mockedExperimentalFeaturesService = jest.mocked(ExperimentalFeaturesService);

const defaultState = {
  search: '',
  selectedAgentPolicies: [],
  selectedStatus: ['healthy', 'unhealthy', 'orphaned', 'updating', 'offline'],
  selectedTags: [],
  showUpgradeable: false,
  sort: { field: 'enrolled_at', direction: 'desc' },
  page: { index: 0, size: 20 },
};

jest.mock('./use_session_agent_list_state', () => {
  let currentMockState = { ...defaultState };

  const mockUseSessionAgentListState = jest.fn(() => {
    const mockUpdateTableState = jest.fn((updates: any) => {
      currentMockState = { ...currentMockState, ...updates };
    });

    return {
      ...currentMockState,
      updateTableState: mockUpdateTableState,
      onTableChange: jest.fn(),
      clearFilters: jest.fn(),
      resetToDefaults: jest.fn(),
    };
  });

  return {
    useSessionAgentListState: mockUseSessionAgentListState,
    getDefaultAgentListState: jest.fn(() => defaultState),
    defaultAgentListState: defaultState,
  };
});

jest.mock('../../../../hooks', () => ({
  ...jest.requireActual('../../../../hooks'),
  sendGetAgentsForRq: jest.fn().mockResolvedValue({
    statusSummary: {},
    items: [
      {
        id: 'agent123',
        policy_id: 'agent-policy-1',
      },
    ],
    total: 5,
  }),
  sendGetAgentStatus: jest.fn().mockResolvedValue({
    data: {
      results: {
        inactive: 2,
      },
      totalInactive: 2,
    },
  }),
  sendBulkGetAgentPoliciesForRq: jest.fn().mockReturnValue({
    items: [
      { id: 'agent-policy-1', name: 'Agent policy 1', namespace: 'default' },
      {
        id: 'agent-policy-managed',
        name: 'Managed Agent policy',
        namespace: 'default',
        managed: true,
      },
    ],
  }),
  sendGetAgentPolicies: jest.fn().mockReturnValue({
    data: {
      items: [
        { id: 'agent-policy-1', name: 'Agent policy 1', namespace: 'default' },
        {
          id: 'agent-policy-managed',
          name: 'Managed Agent policy',
          namespace: 'default',
          managed: true,
        },
      ],
    },
  }),
  useGetAgentPolicies: jest.fn().mockReturnValue({
    data: {
      items: [
        { id: 'agent-policy-1', name: 'Agent policy 1', namespace: 'default' },
        {
          id: 'agent-policy-managed',
          name: 'Managed Agent policy',
          namespace: 'default',
          managed: true,
        },
      ],
    },
    error: undefined,
    isLoading: false,
    resendRequest: jest.fn(),
  } as any),
  sendGetAgentTagsForRq: jest.fn().mockReturnValue({ items: ['tag1', 'tag2'] }),
  sendGetActionStatus: jest.fn().mockResolvedValue({ data: { items: [] } }),
  useStartServices: jest.fn().mockReturnValue({
    notifications: {
      toasts: {
        addError: jest.fn(),
      },
    },
    cloud: {},
    data: { dataViews: { getFieldsForWildcard: jest.fn() } },
  }),
  useRestartAgentAction: jest.fn().mockReturnValue({ isRestartAgentActionEnabled: true }),
  useAgentListOverview: jest.fn().mockReturnValue({ isAgentListOverviewEnabled: false }),
}));

describe('useFetchAgentsData', () => {
  const startServices = useStartServices();
  const mockErrorToast = startServices.notifications.toasts.addError as jest.Mock;

  beforeAll(() => {
    mockedExperimentalFeaturesService.get.mockReturnValue({} as any);
  });

  beforeEach(() => {
    mockErrorToast.mockReset();
    mockErrorToast.mockResolvedValue({});
    const { sendGetAgentTagsForRq, sendGetActionStatus } = jest.requireMock('../../../../hooks');
    sendGetAgentTagsForRq.mockReturnValue({ items: ['tag1', 'tag2'] });
    sendGetActionStatus.mockResolvedValue({ data: { items: [] } });
  });

  describe('by version view', () => {
    const mockViewMode = (viewMode: 'list' | 'byVersion', isOverviewEnabled: boolean) => {
      jest.mocked(useAgentListOverview).mockReturnValue({
        isAgentListOverviewEnabled: isOverviewEnabled,
      });
      jest.mocked(useSessionAgentListState).mockReturnValue({
        ...defaultState,
        viewMode,
        updateTableState: jest.fn(),
        onTableChange: jest.fn(),
        clearFilters: jest.fn(),
      } as any);
    };

    let originalSessionStateImplementation: ReturnType<
      typeof jest.mocked<typeof useSessionAgentListState>
    >['getMockImplementation'] extends () => infer R
      ? R
      : never;

    beforeEach(() => {
      originalSessionStateImplementation = jest
        .mocked(useSessionAgentListState)
        .getMockImplementation();
    });

    afterEach(() => {
      jest.mocked(useAgentListOverview).mockReturnValue({ isAgentListOverviewEnabled: false });
      jest.mocked(useSessionAgentListState).mockImplementation(originalSessionStateImplementation!);
    });

    it('requests no page of agents and no status summary', async () => {
      mockViewMode('byVersion', true);
      jest.mocked(mockedSendGetAgentsForRq).mockClear();

      const renderer = createFleetTestRendererMock();
      const { result } = renderer.renderHook(() => useFetchAgentsData());
      await waitFor(() => {
        expect(result.current.isLoading).toBe(false);
      });

      expect(result.current.viewMode).toBe('byVersion');
      expect(mockedSendGetAgentsForRq).toHaveBeenCalledWith(
        expect.objectContaining({ perPage: 0, getStatusSummary: false, withMetrics: false })
      );
    });

    it('keeps the list view when the agent list overview is disabled', async () => {
      mockViewMode('byVersion', false);
      jest.mocked(mockedSendGetAgentsForRq).mockClear();

      const renderer = createFleetTestRendererMock();
      const { result } = renderer.renderHook(() => useFetchAgentsData());
      await waitFor(() => {
        expect(result.current.isLoading).toBe(false);
      });

      expect(result.current.viewMode).toBe('list');
      expect(mockedSendGetAgentsForRq).toHaveBeenCalledWith(
        expect.objectContaining({ perPage: 20, getStatusSummary: true })
      );
    });
  });

  it('should fetch agents and agent policies data', async () => {
    const renderer = createFleetTestRendererMock();
    const { result } = renderer.renderHook(() => useFetchAgentsData());
    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result?.current.selectedStatus).toEqual([
      'healthy',
      'unhealthy',
      'orphaned',
      'updating',
      'offline',
    ]);
    expect(result?.current.allAgentPolicies).toEqual([
      {
        id: 'agent-policy-1',
        name: 'Agent policy 1',
        namespace: 'default',
      },
      {
        id: 'agent-policy-managed',
        managed: true,
        name: 'Managed Agent policy',
        namespace: 'default',
      },
    ]);

    expect(result?.current.agentPoliciesIndexedById).toEqual({
      'agent-policy-1': {
        id: 'agent-policy-1',
        name: 'Agent policy 1',
        namespace: 'default',
      },
    });
    expect(result?.current.kuery).toEqual(
      'status:online or (status:error or status:degraded) or status:orphaned or (status:updating or status:unenrolling or status:enrolling) or status:offline'
    );

    expect(result?.current.page).toEqual({ index: 0, size: 20 });
    expect(result?.current.pageSizeOptions).toEqual([...FLEET_PAGE_SIZE_OPTIONS]);
  });

  it('should drop selected agent policies that are not available when agentless policies are hidden', async () => {
    const sessionMock = jest.requireMock('./use_session_agent_list_state')
      .useSessionAgentListState as jest.Mock;
    const originalImplementation = sessionMock.getMockImplementation();
    const updateTableState = jest.fn();
    sessionMock.mockImplementation(() => ({
      ...defaultState,
      selectedAgentPolicies: ['agent-policy-1', 'agentless-policy'],
      updateTableState,
      onTableChange: jest.fn(),
      clearFilters: jest.fn(),
      resetToDefaults: jest.fn(),
    }));

    try {
      const renderer = createFleetTestRendererMock();
      renderer.renderHook(() => useFetchAgentsData());

      await waitFor(() => {
        expect(updateTableState).toHaveBeenCalledWith({
          selectedAgentPolicies: ['agent-policy-1'],
        });
      });
    } finally {
      sessionMock.mockImplementation(originalImplementation);
    }
  });

  it('sync querystring kuery with current search', async () => {
    const renderer = createFleetTestRendererMock();
    const { result } = renderer.renderHook(() => useFetchAgentsData());

    await waitFor(() => expect(renderer.history.location.search).toEqual(''));

    // Set search
    await act(async () => {
      result.current.setSearch('active:true');
    });

    await waitFor(() => expect(renderer.history.location.search).toEqual('?kuery=active%3Atrue'));

    // Clear search
    await act(async () => {
      result.current.setSearch('');
    });

    await waitFor(() => expect(renderer.history.location.search).toEqual(''));
  });

  it('should update allTags when tags are fetched', async () => {
    const renderer = createFleetTestRendererMock();
    const { result } = renderer.renderHook(() => useFetchAgentsData());

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.allTags).toEqual(['tag1', 'tag2']);
  });

  describe('request retries', () => {
    // The default test query client disables retries, enable them (without delay) to exercise the hook's own retry policy
    const RetryingQueryClientWrapper: React.FC<React.PropsWithChildren<unknown>> = ({
      children,
    }) => {
      const [queryClient] = React.useState(
        () => new QueryClient({ defaultOptions: { queries: { retry: 3, retryDelay: 0 } } })
      );
      return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
    };

    let defaultImplementation: ((...args: unknown[]) => unknown) | undefined;

    beforeEach(() => {
      const { sendGetAgentsForRq } = jest.requireMock('../../../../hooks');
      defaultImplementation = sendGetAgentsForRq.getMockImplementation();
    });

    afterEach(() => {
      const { sendGetAgentsForRq } = jest.requireMock('../../../../hooks');
      sendGetAgentsForRq.mockImplementation(defaultImplementation);
    });

    it('does not retry and shows a single error toast when the request is a 400', async () => {
      const { sendGetAgentsForRq } = jest.requireMock('../../../../hooks');
      sendGetAgentsForRq.mockClear();
      sendGetAgentsForRq.mockRejectedValue(
        Object.assign(new Error('Invalid KQL query'), { statusCode: 400 })
      );

      const renderer = createFleetTestRendererMock();
      renderer.renderHook(() => useFetchAgentsData(), RetryingQueryClientWrapper);

      await waitFor(() => {
        expect(mockErrorToast).toHaveBeenCalledTimes(1);
      });
      // leave room for any (unexpected) retry to happen
      await new Promise((resolve) => setTimeout(resolve, 100));

      expect(sendGetAgentsForRq).toHaveBeenCalledTimes(1);
      expect(mockErrorToast).toHaveBeenCalledTimes(1);
    });

    it('keeps retrying transient server errors', async () => {
      const { sendGetAgentsForRq } = jest.requireMock('../../../../hooks');
      sendGetAgentsForRq.mockClear();
      sendGetAgentsForRq.mockRejectedValue(
        Object.assign(new Error('Server error'), { statusCode: 500 })
      );

      const renderer = createFleetTestRendererMock();
      renderer.renderHook(() => useFetchAgentsData(), RetryingQueryClientWrapper);

      await waitFor(() => {
        expect(sendGetAgentsForRq).toHaveBeenCalledTimes(4);
      });
    });

    describe('polling', () => {
      const REFRESH_INTERVAL_MS = 30000;

      beforeEach(() => {
        jest.useFakeTimers();
      });

      afterEach(() => {
        jest.useRealTimers();
      });

      const advance = async (ms: number) => {
        await act(async () => {
          await jest.advanceTimersByTimeAsync(ms);
        });
      };

      it('stops polling after a 400 until a refetch succeeds', async () => {
        const { sendGetAgentsForRq } = jest.requireMock('../../../../hooks');
        sendGetAgentsForRq.mockClear();
        sendGetAgentsForRq.mockRejectedValue(
          Object.assign(new Error('Invalid KQL query'), { statusCode: 400 })
        );

        const renderer = createFleetTestRendererMock();
        const { result } = renderer.renderHook(
          () => useFetchAgentsData(),
          RetryingQueryClientWrapper
        );

        await advance(0);
        expect(sendGetAgentsForRq).toHaveBeenCalledTimes(1);
        expect(mockErrorToast).toHaveBeenCalledTimes(1);

        await advance(REFRESH_INTERVAL_MS * 3);
        expect(sendGetAgentsForRq).toHaveBeenCalledTimes(1);
        expect(mockErrorToast).toHaveBeenCalledTimes(1);

        // a successful fetch (e.g. after the query was fixed) clears the error and polling resumes
        sendGetAgentsForRq.mockImplementation(defaultImplementation);
        await act(async () => {
          await result.current.fetchData();
        });
        // a successful fetch sends more than one request (agents list and managed agents)
        const callsAfterRefetch = sendGetAgentsForRq.mock.calls.length;
        expect(callsAfterRefetch).toBeGreaterThan(1);

        await advance(REFRESH_INTERVAL_MS + 1000);
        expect(sendGetAgentsForRq.mock.calls.length).toBeGreaterThan(callsAfterRefetch);
      });

      it('keeps polling after a successful response', async () => {
        const { sendGetAgentsForRq } = jest.requireMock('../../../../hooks');
        sendGetAgentsForRq.mockClear();

        const renderer = createFleetTestRendererMock();
        renderer.renderHook(() => useFetchAgentsData(), RetryingQueryClientWrapper);

        await advance(0);
        const callsAfterFirstFetch = sendGetAgentsForRq.mock.calls.length;
        expect(callsAfterFirstFetch).toBeGreaterThan(0);

        await advance(REFRESH_INTERVAL_MS + 1000);
        expect(sendGetAgentsForRq.mock.calls.length).toBeGreaterThan(callsAfterFirstFetch);
      });

      it('keeps polling after a 500 once the retries are exhausted', async () => {
        const { sendGetAgentsForRq } = jest.requireMock('../../../../hooks');
        sendGetAgentsForRq.mockClear();
        sendGetAgentsForRq.mockRejectedValue(
          Object.assign(new Error('Server error'), { statusCode: 500 })
        );

        const renderer = createFleetTestRendererMock();
        renderer.renderHook(() => useFetchAgentsData(), RetryingQueryClientWrapper);

        await advance(1000);
        // initial request + 3 retries
        expect(sendGetAgentsForRq).toHaveBeenCalledTimes(4);

        await advance(REFRESH_INTERVAL_MS + 1000);
        expect(sendGetAgentsForRq.mock.calls.length).toBeGreaterThan(4);
      });
    });
  });

  describe('allTags', () => {
    it('should be updated to empty array when all tags are removed', async () => {
      const { sendGetAgentTagsForRq } = jest.requireMock('../../../../hooks');

      sendGetAgentTagsForRq.mockResolvedValueOnce({ items: ['tag1'] });

      const renderer = createFleetTestRendererMock();
      const { result } = renderer.renderHook(() => useFetchAgentsData());

      await waitFor(() => {
        expect(result.current.isLoading).toBe(false);
      });

      expect(result.current.allTags).toEqual(['tag1']);

      // Simulate removing the last tag - server returns empty array
      sendGetAgentTagsForRq.mockResolvedValueOnce({ items: [] });

      await act(async () => {
        await result.current.fetchData({ refreshTags: true });
      });

      await waitFor(() => {
        expect(result.current.allTags).toEqual([]);
      });
    });

    it('should be updated when tags change from multiple to fewer', async () => {
      const { sendGetAgentTagsForRq } = jest.requireMock('../../../../hooks');

      sendGetAgentTagsForRq.mockResolvedValueOnce({ items: ['tag1', 'tag2', 'tag3'] });

      const renderer = createFleetTestRendererMock();
      const { result } = renderer.renderHook(() => useFetchAgentsData());

      await waitFor(() => {
        expect(result.current.isLoading).toBe(false);
      });

      expect(result.current.allTags).toEqual(['tag1', 'tag2', 'tag3']);

      // Remove one tag - server returns fewer tags
      sendGetAgentTagsForRq.mockResolvedValueOnce({ items: ['tag1', 'tag2'] });

      await act(async () => {
        await result.current.fetchData({ refreshTags: true });
      });

      await waitFor(() => {
        expect(result.current.allTags).toEqual(['tag1', 'tag2']);
      });
    });

    it('should not be updated when they have not changed', async () => {
      const { sendGetAgentTagsForRq } = jest.requireMock('../../../../hooks');

      sendGetAgentTagsForRq.mockResolvedValue({ items: ['tag1', 'tag2'] });

      const renderer = createFleetTestRendererMock();
      const { result } = renderer.renderHook(() => useFetchAgentsData());

      await waitFor(() => {
        expect(result.current.isLoading).toBe(false);
      });

      const initialTags = result.current.allTags;
      expect(initialTags).toEqual(['tag1', 'tag2']);

      await act(async () => {
        await result.current.fetchData({ refreshTags: true });
      });

      await waitFor(() => {
        // Tags should still be the same reference (no unnecessary state update)
        expect(result.current.allTags).toEqual(['tag1', 'tag2']);
      });
    });
  });

  describe('error action ids', () => {
    it('calls sendGetActionStatus with latest window and accumulates error action ids', async () => {
      const { sendGetActionStatus } = jest.requireMock('../../../../hooks');
      sendGetActionStatus.mockImplementation((opts: { scheduledOnly?: boolean }) => {
        if (opts.scheduledOnly) return Promise.resolve({ data: { items: [] } });
        return Promise.resolve({
          data: {
            items: [
              { actionId: 'action-err-1', latestErrors: [{ error: 'oops' }] },
              { actionId: 'action-ok-1', latestErrors: [] },
            ],
          },
        });
      });

      const renderer = createFleetTestRendererMock();
      const { result } = renderer.renderHook(() => useFetchAgentsData());

      await waitFor(() => {
        expect(result.current.latestAgentActionErrors).toContain('action-err-1');
      });
      expect(result.current.latestAgentActionErrors).not.toContain('action-ok-1');

      const calls = sendGetActionStatus.mock.calls.filter(
        ([opts]: [{ scheduledOnly?: boolean }]) => !opts.scheduledOnly
      );
      expect(calls[0][0]).toMatchObject({ latest: expect.any(Number) });
    });
  });

  describe('scheduledActionsCount', () => {
    it('returns 0 when there are no scheduled UNENROLL actions', async () => {
      const { sendGetActionStatus } = jest.requireMock('../../../../hooks');
      sendGetActionStatus.mockResolvedValue({ data: { items: [] } });

      const renderer = createFleetTestRendererMock();
      const { result } = renderer.renderHook(() => useFetchAgentsData());

      await waitFor(() => {
        expect(result.current.isLoading).toBe(false);
      });

      expect(result.current.scheduledActionsCount).toBe(0);
    });

    it('sums nbAgentsActioned for future UNENROLL actions', async () => {
      const futureTime = new Date(Date.now() + 3600_000).toISOString();
      const { sendGetActionStatus } = jest.requireMock('../../../../hooks');
      sendGetActionStatus.mockImplementation(({ scheduledOnly }: { scheduledOnly?: boolean }) => {
        if (!scheduledOnly) return Promise.resolve({ data: { items: [] } });
        return Promise.resolve({
          data: {
            items: [
              {
                actionId: 'sched-1',
                type: 'UNENROLL',
                status: 'IN_PROGRESS',
                startTime: futureTime,
                nbAgentsActioned: 5,
              },
              {
                actionId: 'sched-2',
                type: 'UNENROLL',
                status: 'IN_PROGRESS',
                startTime: futureTime,
                nbAgentsActioned: 3,
              },
            ],
          },
        });
      });

      const renderer = createFleetTestRendererMock();
      const { result } = renderer.renderHook(() => useFetchAgentsData());

      await waitFor(() => {
        expect(result.current.scheduledActionsCount).toBe(8);
      });
    });

    it('excludes non-UNENROLL scheduled actions', async () => {
      const futureTime = new Date(Date.now() + 3600_000).toISOString();
      const { sendGetActionStatus } = jest.requireMock('../../../../hooks');
      sendGetActionStatus.mockImplementation(({ scheduledOnly }: { scheduledOnly?: boolean }) => {
        if (!scheduledOnly) return Promise.resolve({ data: { items: [] } });
        return Promise.resolve({
          data: {
            items: [
              {
                actionId: 'sched-upgrade',
                type: 'UPGRADE',
                status: 'IN_PROGRESS',
                startTime: futureTime,
                nbAgentsActioned: 10,
              },
              {
                actionId: 'sched-unenroll',
                type: 'UNENROLL',
                status: 'IN_PROGRESS',
                startTime: futureTime,
                nbAgentsActioned: 4,
              },
            ],
          },
        });
      });

      const renderer = createFleetTestRendererMock();
      const { result } = renderer.renderHook(() => useFetchAgentsData());

      await waitFor(() => {
        expect(result.current.scheduledActionsCount).toBe(4);
      });
    });

    it('calls sendGetActionStatus with scheduledOnly: true', async () => {
      const { sendGetActionStatus } = jest.requireMock('../../../../hooks');
      sendGetActionStatus.mockResolvedValue({ data: { items: [] } });

      const renderer = createFleetTestRendererMock();
      renderer.renderHook(() => useFetchAgentsData());

      await waitFor(() => {
        const scheduledCall = sendGetActionStatus.mock.calls.find(
          ([opts]: [{ scheduledOnly?: boolean }]) => opts.scheduledOnly === true
        );
        expect(scheduledCall).toBeDefined();
        expect(scheduledCall[0]).not.toHaveProperty('latest');
      });
    });
  });
});
