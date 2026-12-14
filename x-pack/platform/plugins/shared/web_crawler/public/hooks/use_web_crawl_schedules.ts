/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMutation, useQuery, useQueryClient } from '@kbn/react-query';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import {
  WEB_CRAWL_WORKFLOW_TAG,
  WORKFLOWS_API_VERSION,
  WORKFLOWS_PATH,
  WORKFLOW_PATH,
} from '../../common/constants';
import type { WebCrawlSchedule, WebCrawlScheduleRequest } from '../../common/types';
import type { WebCrawlerServices } from '../types';
import type { WebCrawlHttpError } from './use_web_crawls';
import { WEB_CRAWLS_QUERY_KEY, getWebCrawlErrorMessage } from './use_web_crawls';

const WORKFLOWS_APP_ID = 'workflows';
const WORKFLOWS_FEATURE_ID = 'workflowsManagement';
const MAX_SCHEDULES = 100;
const SCHEDULES_QUERY_KEY = [...WEB_CRAWLS_QUERY_KEY, 'schedules'];

interface WorkflowSummary {
  id: string;
  name: string;
  enabled: boolean;
}

/** Crawl schedules are workflows tagged `web-crawl`. */
export const useWebCrawlSchedules = () => {
  const { application, chrome, http } = useKibana<WebCrawlerServices>().services;
  const queryClient = useQueryClient();
  const capabilities = application.capabilities[WORKFLOWS_FEATURE_ID];
  // The Workflows app is registered even for users without access, so check the capability too
  const canRead = chrome.navLinks.has(WORKFLOWS_APP_ID) && capabilities?.readWorkflow === true;
  const canCreate = canRead && capabilities?.createWorkflow === true;

  const { data: schedules = [], error: listError } = useQuery<
    WebCrawlSchedule[],
    WebCrawlHttpError
  >({
    queryKey: SCHEDULES_QUERY_KEY,
    queryFn: async () => {
      const { results } = await http.get<{ results: WorkflowSummary[] }>(WORKFLOWS_PATH, {
        query: { tags: WEB_CRAWL_WORKFLOW_TAG, size: MAX_SCHEDULES },
        version: WORKFLOWS_API_VERSION,
      });
      return results.map(({ id, name, enabled }) => ({ workflowId: id, name, enabled }));
    },
    enabled: canRead,
    retry: false,
  });

  const create = useMutation<WorkflowSummary, WebCrawlHttpError, WebCrawlScheduleRequest>({
    mutationFn: async (request) => {
      // Keeps the workflow YAML tooling out of the page's bundle until a schedule is created
      const { buildWebCrawlWorkflowYaml } = await import('../../common/web_crawl_schedule');
      return http.post<WorkflowSummary>(WORKFLOW_PATH, {
        body: JSON.stringify({ yaml: buildWebCrawlWorkflowYaml(request) }),
        version: WORKFLOWS_API_VERSION,
      });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: SCHEDULES_QUERY_KEY }),
  });

  return {
    canRead,
    canCreate,
    schedules,
    listErrorMessage: getWebCrawlErrorMessage(listError),
    createSchedule: create.mutate,
    isCreating: create.isLoading,
    createErrorMessage: getWebCrawlErrorMessage(create.error),
    resetCreate: create.reset,
    getWorkflowUrl: (workflowId: string) =>
      application.getUrlForApp(WORKFLOWS_APP_ID, { path: `/${encodeURIComponent(workflowId)}` }),
  };
};
