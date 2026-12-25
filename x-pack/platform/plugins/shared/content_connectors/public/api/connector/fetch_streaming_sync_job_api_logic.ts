/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConnectorSyncJob } from '@kbn/search-connectors';

import type { HttpSetup } from '@kbn/core/public';
import type { Actions } from '../api_logic/create_api_logic';
import { createApiLogic } from '../api_logic/create_api_logic';

export interface FetchStreamingSyncJobArgs {
  connectorId: string;
  http?: HttpSetup;
}

export interface FetchStreamingSyncJobResponse {
  syncJob: ConnectorSyncJob | null;
}

export const fetchStreamingSyncJob = async ({ connectorId, http }: FetchStreamingSyncJobArgs) => {
  const route = `/internal/content_connectors/connectors/${encodeURIComponent(
    connectorId
  )}/streaming_sync_job`;

  return await http?.get<FetchStreamingSyncJobResponse>(route);
};

export const FetchStreamingSyncJobApiLogic = createApiLogic(
  ['fetch_streaming_sync_job_api_logic'],
  fetchStreamingSyncJob,
  { clearFlashMessagesOnMakeRequest: false, showErrorFlash: false }
);

export type FetchStreamingSyncJobActions = Actions<
  FetchStreamingSyncJobArgs,
  FetchStreamingSyncJobResponse | undefined
>;
