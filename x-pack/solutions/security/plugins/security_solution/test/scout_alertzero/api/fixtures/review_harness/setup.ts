/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import {
  ALERTZERO_BALANCED_INFERENCE_FEATURE_ID,
  ALERTZERO_INFERENCE_PARENT_FEATURE_ID,
  ALERTZERO_WORKERS_URL,
  buildServiceAccountUrl,
  buildWorkerUrl,
  getWorkerRoleName,
  SECURITY_SERVICE_ACCOUNT_URL,
  WORKER_SERVICE_ACCOUNT_NAMES,
  type ListWorkersResponse,
  type UpdateWorkerRequestBody,
} from '@kbn/alertzero-common';
import { spaceUrl } from '../helpers';
import { expectStatus, INTERNAL_V1_HEADERS, type SpaceArgs, type WorkerId } from './api';

const SEARCH_INFERENCE_SETTINGS_PATH = 'internal/search_inference_endpoints/settings';

interface InferenceSettings {
  data?: { features?: Array<{ feature_id: string }> };
}

/** Points the given AlertZero model features of the space at an inference endpoint or connector. */
export const pinModelToEndpoint = async ({
  apiClient,
  headers,
  spaceId,
  endpointId,
  featureIds = [ALERTZERO_BALANCED_INFERENCE_FEATURE_ID],
}: SpaceArgs & {
  endpointId: string;
  /** The features the review's agent steps run on. Defaults to the balanced one. */
  featureIds?: readonly string[];
}): Promise<void> => {
  // The parent feature is pinned too, so enabling the worker is not blocked for lack of a model.
  const settingsUrl = spaceUrl(SEARCH_INFERENCE_SETTINGS_PATH, spaceId);
  const current = await apiClient.get<InferenceSettings>(settingsUrl, {
    headers: { ...headers, ...INTERNAL_V1_HEADERS },
    responseType: 'json',
  });
  expectStatus('Read the inference settings', current);
  const pinned = new Set<string>([ALERTZERO_INFERENCE_PARENT_FEATURE_ID, ...featureIds]);
  const features = (current.body.data?.features ?? []).filter(
    ({ feature_id: featureId }) => !pinned.has(featureId)
  );
  const put = await apiClient.put(settingsUrl, {
    headers: { ...headers, ...INTERNAL_V1_HEADERS },
    responseType: 'json',
    body: {
      features: [
        ...features,
        ...[...pinned].map((featureId) => ({
          feature_id: featureId,
          endpoints: [{ id: endpointId }],
        })),
      ],
    },
  });
  expectStatus('Pin the AlertZero features to the model', put);
};

/**
 * Points the given AlertZero model features of the space at the LLM proxy and returns the
 * connector id. Defaults to the balanced feature, which the rule tuning diagnosis runs on.
 */
export const pinModelToProxy = async ({
  apiClient,
  headers,
  spaceId,
  proxyPort,
  featureIds = [ALERTZERO_BALANCED_INFERENCE_FEATURE_ID],
}: SpaceArgs & {
  proxyPort: number;
  featureIds?: readonly string[];
}): Promise<string> => {
  const connector = await apiClient.post<{ id: string }>(
    spaceUrl('api/actions/connector', spaceId),
    {
      headers,
      responseType: 'json',
      body: {
        name: `scout-rule-tuning-proxy-${spaceId}`,
        connector_type_id: '.gen-ai',
        config: {
          apiProvider: 'OpenAI',
          apiUrl: `http://localhost:${proxyPort}`,
          defaultModel: 'gpt-4',
        },
        secrets: { apiKey: 'scout-test-key' },
      },
    }
  );
  expectStatus('Create the proxy connector', connector);
  const { id: connectorId } = connector.body;
  await pinModelToEndpoint({ apiClient, headers, spaceId, endpointId: connectorId, featureIds });
  return connectorId;
};

/** Creates a service account with the worker's built-in role and returns its id. */
export const createWorkerServiceAccount = async ({
  apiClient,
  headers,
  spaceId,
  workerId,
}: SpaceArgs & { workerId: WorkerId }): Promise<string> => {
  const accountName = WORKER_SERVICE_ACCOUNT_NAMES[workerId];
  const created = await apiClient.post<{ id: string }>(SECURITY_SERVICE_ACCOUNT_URL, {
    headers: { ...headers, 'kbn-xsrf': 'true', 'x-elastic-internal-origin': 'kibana' },
    responseType: 'json',
    body: {
      // Unique, so a run never collides with an account that a failed run left behind.
      name: `${accountName}_scout_${randomUUID().slice(0, 8)}`.slice(0, 50),
      description: `Scout ${workerId} (${spaceId})`,
      roles: [getWorkerRoleName(accountName, { isServerless: false })],
    },
  });
  expectStatus('Create the worker service account', created);
  return created.body.id;
};

/** Deletes a service account, and succeeds when it is already gone. */
export const deleteServiceAccount = async ({
  apiClient,
  headers,
  serviceAccountId,
}: Omit<SpaceArgs, 'spaceId'> & { serviceAccountId: string }): Promise<void> => {
  const deleted = await apiClient.delete(`${buildServiceAccountUrl(serviceAccountId)}?force=true`, {
    headers: { ...headers, 'kbn-xsrf': 'true', 'x-elastic-internal-origin': 'kibana' },
    responseType: 'json',
  });
  expectStatus('Delete the worker service account', deleted, [200, 204, 404]);
};

/** The worker as the space lists it, or undefined before it is installed in the space. */
export const getWorker = async ({
  apiClient,
  headers,
  spaceId,
  workerId,
}: SpaceArgs & { workerId: WorkerId }): Promise<
  ListWorkersResponse['workers'][number] | undefined
> => {
  const listed = await apiClient.get<ListWorkersResponse>(
    spaceUrl(ALERTZERO_WORKERS_URL, spaceId),
    {
      headers: { ...headers, ...INTERNAL_V1_HEADERS },
      responseType: 'json',
    }
  );
  expectStatus('List the workers', listed);
  return listed.body.workers.find(({ id }) => id === workerId);
};

/** Enables or disables a worker in the space, with its settings when given. */
export const setWorker = async ({
  apiClient,
  headers,
  spaceId,
  workerId,
  enabled,
  settings,
}: SpaceArgs & {
  workerId: WorkerId;
  enabled: boolean;
  settings?: {
    serviceAccountId: string;
    autonomy: 'manual' | 'assisted';
    extras?: Record<string, number>;
  };
}): Promise<void> => {
  const worker = await getWorker({ apiClient, headers, spaceId, workerId });
  const body: UpdateWorkerRequestBody = {
    enabled,
    ...(settings ? { settings, settingsRevision: worker?.settingsRevision ?? null } : {}),
  };
  // Enabling schedules the worker, and its first run starts at once.
  const patched = await apiClient.patch(spaceUrl(buildWorkerUrl(workerId), spaceId), {
    headers: { ...headers, ...INTERNAL_V1_HEADERS },
    responseType: 'json',
    body,
  });
  expectStatus(`${enabled ? 'Enable' : 'Disable'} worker ${workerId}`, patched);
};
