/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { type PropsWithChildren } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@kbn/react-query';
import { applicationServiceMock } from '@kbn/core-application-browser-internal/mocks';
import { chromeServiceMock } from '@kbn/core-chrome-browser-mocks';
import { httpServiceMock } from '@kbn/core-http-browser/mocks';
import {
  WEB_CRAWL_SCHEDULES_PATH,
  WEB_CRAWL_SCHEDULE_WORKFLOW_ID_PREFIX,
} from '../../common/constants';
import type { WebCrawlScheduleRequest } from '../../common/types';
import {
  createHttpError,
  createTestQueryClient,
  createWebCrawlSchedule,
  webCrawlerContextWrapper,
} from '../test_utils';
import { useWebCrawlSchedules } from './use_web_crawl_schedules';

const schedule1 = createWebCrawlSchedule({ id: 'sched/1', url: 'https://example.com/' });
const schedule2 = createWebCrawlSchedule({
  id: 'sched-2',
  url: 'https://elastic.co/',
  enabled: false,
});

const scheduleRequest: WebCrawlScheduleRequest = {
  url: 'https://example.com',
  inferenceId: '.jina-reader',
  maxDepth: 3,
  maxDocuments: 250,
  every: 2,
  unit: 'h',
  enabled: true,
};

interface RenderOptions {
  capabilities?: Record<string, boolean> | null;
  hasWorkflowsApp?: boolean;
}

describe('useWebCrawlSchedules', () => {
  let http: ReturnType<typeof httpServiceMock.createStartContract>;
  let application: ReturnType<typeof applicationServiceMock.createStartContract>;

  const renderSchedules = ({
    capabilities = { readWorkflow: true, readManagedWorkflow: true },
    hasWorkflowsApp = true,
  }: RenderOptions = {}) => {
    application.capabilities = {
      ...application.capabilities,
      ...(capabilities ? { workflowsManagement: capabilities } : {}),
    };
    const chrome = chromeServiceMock.createStartContract();
    chrome.navLinks.has.mockImplementation((id: string) => hasWorkflowsApp && id === 'workflows');

    const queryClient = createTestQueryClient();
    const WebCrawlerContext = webCrawlerContextWrapper({ services: { http, application, chrome } });

    return renderHook(() => useWebCrawlSchedules(), {
      wrapper: ({ children }: PropsWithChildren) => (
        <QueryClientProvider client={queryClient}>
          <WebCrawlerContext>{children}</WebCrawlerContext>
        </QueryClientProvider>
      ),
    });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    http = httpServiceMock.createStartContract();
    http.get.mockResolvedValue({ available: true, schedules: [schedule1, schedule2] });
    application = applicationServiceMock.createStartContract();
    application.getUrlForApp.mockImplementation(
      (appId, options) => `/app/${appId}${options?.path ?? ''}`
    );
  });

  describe('listing', () => {
    it('loads availability and schedules from the internal schedules route', async () => {
      const { result } = renderSchedules();

      await waitFor(() => expect(result.current.isLoading).toBe(false));
      expect(result.current.isAvailable).toBe(true);
      expect(result.current.schedules).toEqual([schedule1, schedule2]);
      expect(http.get).toHaveBeenCalledWith(WEB_CRAWL_SCHEDULES_PATH);
    });

    it('reports list errors when the schedules route fails', async () => {
      http.get.mockRejectedValue(createHttpError('Schedules unavailable', 503));

      const { result } = renderSchedules();

      await waitFor(() => expect(result.current.listErrorMessage).toBe('Schedules unavailable'));
      expect(result.current.isAvailable).toBe(false);
      expect(result.current.schedules).toEqual([]);
    });
  });

  describe('creating and updating', () => {
    it('posts to the schedules route and refreshes the list', async () => {
      const { result } = renderSchedules();
      await waitFor(() => expect(result.current.schedules).toHaveLength(2));
      const created = createWebCrawlSchedule({ id: 'sched-3' });
      http.post.mockResolvedValue(created);
      http.get.mockResolvedValue({ available: true, schedules: [schedule1, schedule2, created] });
      const onSuccess = jest.fn();

      act(() => {
        result.current.createSchedule(scheduleRequest, { onSuccess });
      });

      await waitFor(() => expect(result.current.schedules).toHaveLength(3));
      expect(http.post).toHaveBeenCalledWith(WEB_CRAWL_SCHEDULES_PATH, {
        body: JSON.stringify(scheduleRequest),
      });
      expect(onSuccess).toHaveBeenCalledTimes(1);
    });

    it('puts updates to the encoded schedule route and surfaces errors until reset', async () => {
      const { result } = renderSchedules();
      await waitFor(() => expect(result.current.schedules).toHaveLength(2));
      http.put.mockRejectedValueOnce(createHttpError('Conflict', 409));

      act(() => {
        result.current.updateSchedule({
          id: 'sched/1',
          request: { ...scheduleRequest, expectedVersion: 1 },
        });
      });

      await waitFor(() => expect(result.current.saveErrorMessage).toBe('Conflict'));
      expect(http.put).toHaveBeenCalledWith(`${WEB_CRAWL_SCHEDULES_PATH}/sched%2F1`, {
        body: JSON.stringify({ ...scheduleRequest, expectedVersion: 1 }),
      });

      act(() => {
        result.current.resetSave();
      });
      await waitFor(() => expect(result.current.saveErrorMessage).toBeUndefined());
    });
  });

  describe('row actions', () => {
    it('toggles enablement, runs, and deletes schedules via the server routes', async () => {
      const { result } = renderSchedules();
      await waitFor(() => expect(result.current.schedules).toHaveLength(2));
      http.patch.mockResolvedValue({ id: 'sched/1', enabled: false });
      http.post.mockResolvedValue({ executionId: 'exec-1' });
      http.delete.mockResolvedValue(undefined);

      act(() => {
        result.current.setScheduleEnabled('sched/1', false);
      });
      await waitFor(() =>
        expect(http.patch).toHaveBeenCalledWith(`${WEB_CRAWL_SCHEDULES_PATH}/sched%2F1/enabled`, {
          body: JSON.stringify({ enabled: false }),
        })
      );

      act(() => {
        result.current.runSchedule('sched/1');
      });
      await waitFor(() =>
        expect(http.post).toHaveBeenCalledWith(`${WEB_CRAWL_SCHEDULES_PATH}/sched%2F1/_run`)
      );

      act(() => {
        result.current.deleteSchedule('sched/1');
      });
      await waitFor(() =>
        expect(http.delete).toHaveBeenCalledWith(`${WEB_CRAWL_SCHEDULES_PATH}/sched%2F1`)
      );
    });
  });

  describe('running', () => {
    it('reports a queued run once the server accepted it', async () => {
      const { result } = renderSchedules();
      await waitFor(() => expect(result.current.schedules).toHaveLength(2));
      http.post.mockResolvedValue({ executionId: 'exec-1' });
      const onQueued = jest.fn();

      act(() => {
        result.current.runSchedule('sched/1', onQueued);
      });

      await waitFor(() => expect(onQueued).toHaveBeenCalledTimes(1));
    });

    it('does not report a run the server rejected', async () => {
      const { result } = renderSchedules();
      await waitFor(() => expect(result.current.schedules).toHaveLength(2));
      http.post.mockRejectedValue(createHttpError('Run failed', 500));
      const onQueued = jest.fn();

      act(() => {
        result.current.runSchedule('sched/1', onQueued);
      });

      await waitFor(() => expect(result.current.actionErrorMessage).toBe('Run failed'));
      expect(onQueued).not.toHaveBeenCalled();
    });
  });

  describe('permissions', () => {
    it('allows no schedule changes with read-only Workflows access', () => {
      const { result } = renderSchedules();

      expect(result.current).toEqual(
        expect.objectContaining({
          canCreate: false,
          canEdit: false,
          canRun: false,
          canDelete: false,
        })
      );
    });

    it('maps each action to its Workflows capability', () => {
      const { result } = renderSchedules({
        capabilities: {
          readWorkflow: true,
          readManagedWorkflow: true,
          createWorkflow: true,
          updateWorkflow: true,
          executeWorkflow: true,
        },
      });

      expect(result.current).toEqual(
        expect.objectContaining({
          canCreate: true,
          canEdit: true,
          canRun: true,
          canDelete: false,
        })
      );
    });

    it('does not list schedules without read access to managed workflows', () => {
      const { result } = renderSchedules({ capabilities: { readWorkflow: true } });

      expect(result.current.isLoading).toBe(false);
      expect(result.current.isAvailable).toBe(false);
      expect(http.get).not.toHaveBeenCalled();
    });

    it('reports a saved enablement change', async () => {
      const { result } = renderSchedules();
      await waitFor(() => expect(result.current.schedules).toHaveLength(2));
      http.patch.mockResolvedValue({ id: 'sched-2', enabled: true });
      const onSaved = jest.fn();

      act(() => {
        result.current.setScheduleEnabled('sched-2', true, onSaved);
      });

      await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    });

    it('needs the update capability to create a schedule', () => {
      const { result } = renderSchedules({ capabilities: { createWorkflow: true } });

      expect(result.current.canCreate).toBe(false);
    });
  });

  describe('getWorkflowUrl', () => {
    it('links to custom workflows when the Workflows app and read capability are available', () => {
      const { result } = renderSchedules();

      expect(result.current.getWorkflowUrl('custom/id')).toBe('/app/workflows/custom%2Fid');
      expect(
        result.current.getWorkflowUrl(`${WEB_CRAWL_SCHEDULE_WORKFLOW_ID_PREFIX}-abc`)
      ).toBeUndefined();
    });

    it('returns undefined when the Workflows app or read capability is unavailable', () => {
      const noApp = renderSchedules({ hasWorkflowsApp: false });
      expect(noApp.result.current.getWorkflowUrl('custom-1')).toBeUndefined();

      const noCap = renderSchedules({ capabilities: {} });
      expect(noCap.result.current.getWorkflowUrl('custom-1')).toBeUndefined();
    });
  });
});
