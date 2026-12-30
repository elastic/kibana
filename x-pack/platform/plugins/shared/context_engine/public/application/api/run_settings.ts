/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildPath } from '@kbn/core-http-browser';
import type { HttpStart } from '@kbn/core-http-browser';
import {
  AI_INDEX_INTERNAL_API_VERSION,
  AI_INDEX_RUN_SETTINGS_PATH,
  AI_INDEX_RUN_SETTINGS_PAUSE_PATH,
  AI_INDEX_RUN_SETTINGS_RESUME_PATH,
  AI_INDEX_RUN_SETTINGS_WORKFLOW_PATH,
} from '../../../common/constants';
import type {
  DryRunRunSettingsResponse,
  PutRunSettingsRequest,
  PutRunSettingsResponse,
  RunSettingsResponse,
} from '../../../common/http_api/run_settings';

const version = AI_INDEX_INTERNAL_API_VERSION;

/** Fetches the budget, settings, pause state and automations of an AI index. */
export const getRunSettings = (
  http: HttpStart,
  { aiIndexId, signal }: { aiIndexId: string; signal?: AbortSignal }
): Promise<RunSettingsResponse> =>
  http.get<RunSettingsResponse>(buildPath(AI_INDEX_RUN_SETTINGS_PATH, { aiIndexId }), {
    version,
    ...(signal ? { signal } : {}),
  });

/** Writes the budget and settings; the server applies them to the workflows. */
export const putRunSettings = (
  http: HttpStart,
  { aiIndexId, body }: { aiIndexId: string; body: PutRunSettingsRequest }
): Promise<PutRunSettingsResponse> =>
  http.put<PutRunSettingsResponse>(buildPath(AI_INDEX_RUN_SETTINGS_PATH, { aiIndexId }), {
    version,
    body: JSON.stringify(body),
  });

/** Lists what a budget tier would overwrite, changing nothing. */
export const dryRunRunSettings = (
  http: HttpStart,
  { aiIndexId, body }: { aiIndexId: string; body: PutRunSettingsRequest }
): Promise<DryRunRunSettingsResponse> =>
  http.put<DryRunRunSettingsResponse>(buildPath(AI_INDEX_RUN_SETTINGS_PATH, { aiIndexId }), {
    version,
    query: { dry_run: true },
    body: JSON.stringify(body),
  });

/** Turns Run automations off. */
export const pauseRunSettings = (
  http: HttpStart,
  { aiIndexId }: { aiIndexId: string }
): Promise<PutRunSettingsResponse> =>
  http.post<PutRunSettingsResponse>(buildPath(AI_INDEX_RUN_SETTINGS_PAUSE_PATH, { aiIndexId }), {
    version,
  });

/** Turns Run automations on, or enables the automations disabled outside the page. */
export const resumeRunSettings = (
  http: HttpStart,
  { aiIndexId }: { aiIndexId: string }
): Promise<PutRunSettingsResponse> =>
  http.post<PutRunSettingsResponse>(buildPath(AI_INDEX_RUN_SETTINGS_RESUME_PATH, { aiIndexId }), {
    version,
  });

/** Changes how often one automation runs. */
export const putRunSettingsWorkflow = (
  http: HttpStart,
  { aiIndexId, workflowId, interval }: { aiIndexId: string; workflowId: string; interval: string }
): Promise<RunSettingsResponse> =>
  http.put<RunSettingsResponse>(
    buildPath(AI_INDEX_RUN_SETTINGS_WORKFLOW_PATH, { aiIndexId, workflowId }),
    { version, body: JSON.stringify({ interval }) }
  );
