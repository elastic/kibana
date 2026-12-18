/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMutation, useQuery, useQueryClient } from '@kbn/react-query';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import {
  WEB_CRAWL_SCHEDULES_PATH,
  WEB_CRAWL_SCHEDULE_ENABLED_PATH,
  WEB_CRAWL_SCHEDULE_PATH,
  WEB_CRAWL_SCHEDULE_RUN_PATH,
  WEB_CRAWL_SCHEDULE_WORKFLOW_ID_PREFIX,
} from '../../common/constants';
import type {
  WebCrawlSchedule,
  WebCrawlScheduleListResponse,
  WebCrawlScheduleRequest,
  WebCrawlScheduleRunResponse,
  WebCrawlScheduleSetEnabledResponse,
  WebCrawlScheduleUpdateRequest,
} from '../../common/types';
import type { WebCrawlerServices } from '../types';
import type { WebCrawlHttpError } from './use_web_crawls';
import { WEB_CRAWLS_QUERY_KEY, getWebCrawlErrorMessage } from './use_web_crawls';

const WORKFLOWS_APP_ID = 'workflows';
const WORKFLOWS_FEATURE_ID = 'workflowsManagement';
const SCHEDULES_QUERY_KEY = [...WEB_CRAWLS_QUERY_KEY, 'schedules'];

const toSchedulePath = (path: string, id: string): string =>
  path.replace('{id}', encodeURIComponent(id));

export interface UpdateWebCrawlScheduleVariables {
  id: string;
  request: WebCrawlScheduleUpdateRequest;
}

/** Manages scheduled crawls backed by dynamic managed workflows via server routes. */
export const useWebCrawlSchedules = () => {
  const { application, chrome, http } = useKibana<WebCrawlerServices>().services;
  const queryClient = useQueryClient();
  const refreshSchedules = () => queryClient.invalidateQueries({ queryKey: SCHEDULES_QUERY_KEY });

  const capabilities = application.capabilities[WORKFLOWS_FEATURE_ID];
  const canOpenWorkflows =
    chrome.navLinks.has(WORKFLOWS_APP_ID) && capabilities?.readWorkflow === true;
  const canRead = capabilities?.readWorkflow === true && capabilities?.readManagedWorkflow === true;
  const canEdit = capabilities?.updateWorkflow === true;

  const {
    data,
    isLoading,
    error: listError,
  } = useQuery<WebCrawlScheduleListResponse, WebCrawlHttpError>({
    queryKey: SCHEDULES_QUERY_KEY,
    queryFn: () => http.get<WebCrawlScheduleListResponse>(WEB_CRAWL_SCHEDULES_PATH),
    retry: false,
    enabled: canRead,
  });

  const create = useMutation<WebCrawlSchedule, WebCrawlHttpError, WebCrawlScheduleRequest>({
    mutationFn: (request) =>
      http.post<WebCrawlSchedule>(WEB_CRAWL_SCHEDULES_PATH, { body: JSON.stringify(request) }),
    onSuccess: refreshSchedules,
  });

  const update = useMutation<WebCrawlSchedule, WebCrawlHttpError, UpdateWebCrawlScheduleVariables>({
    mutationFn: ({ id, request }) =>
      http.put<WebCrawlSchedule>(toSchedulePath(WEB_CRAWL_SCHEDULE_PATH, id), {
        body: JSON.stringify(request),
      }),
    onSuccess: refreshSchedules,
  });

  // One mutation for row actions so only the error of the most recent one shows
  const { mutate: act, ...action } = useMutation<
    unknown,
    WebCrawlHttpError,
    () => Promise<unknown>
  >({
    mutationFn: (run) => run(),
    onSuccess: refreshSchedules,
  });

  return {
    isAvailable: data?.available ?? false,
    schedules: data?.schedules ?? [],
    isLoading: canRead && isLoading,
    listErrorMessage: getWebCrawlErrorMessage(listError),
    createSchedule: create.mutate,
    updateSchedule: update.mutate,
    isSaving: create.isLoading || update.isLoading,
    saveErrorMessage: getWebCrawlErrorMessage(create.error ?? update.error),
    resetSave: () => {
      create.reset();
      update.reset();
    },
    setScheduleEnabled: (id: string, enabled: boolean, onSaved?: () => unknown) =>
      act(async () => {
        const result = await http.patch<WebCrawlScheduleSetEnabledResponse>(
          toSchedulePath(WEB_CRAWL_SCHEDULE_ENABLED_PATH, id),
          { body: JSON.stringify({ enabled }) }
        );
        await onSaved?.();
        return result;
      }),
    runSchedule: (id: string, onQueued?: () => unknown) =>
      act(async () => {
        const result = await http.post<WebCrawlScheduleRunResponse>(
          toSchedulePath(WEB_CRAWL_SCHEDULE_RUN_PATH, id)
        );
        await onQueued?.();
        return result;
      }),
    deleteSchedule: (id: string) =>
      act(() => http.delete(toSchedulePath(WEB_CRAWL_SCHEDULE_PATH, id))),
    isActing: action.isLoading,
    canCreate: canEdit && capabilities?.createWorkflow === true,
    canEdit,
    canRun: capabilities?.executeWorkflow === true,
    canDelete: capabilities?.deleteWorkflow === true,
    actionErrorMessage: getWebCrawlErrorMessage(action.error),
    getWorkflowUrl: (workflowId: string): string | undefined =>
      canOpenWorkflows && !workflowId.startsWith(`${WEB_CRAWL_SCHEDULE_WORKFLOW_ID_PREFIX}-`)
        ? application.getUrlForApp(WORKFLOWS_APP_ID, {
            path: `/${encodeURIComponent(workflowId)}`,
          })
        : undefined,
  };
};
