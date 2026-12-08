/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/logging';
import type {
  UnitPreviewSampleRequest,
  UnitPreviewSampleResponse,
  UnitPreviewSimulateRequest,
  UnitPreviewSimulateResponse,
} from '../../../common/unit_preview';
import {
  createServiceTransport,
  type ServiceFetch,
  type ServiceSslConfig,
} from '../unit_config/service_transport';
import { serializeUnitYaml } from '../unit_config/unit_yaml';
import {
  previewNotConfiguredError,
  statusErrorFromPreviewResponse,
  unreadablePreviewResponseError,
  type PreviewOperation,
} from './preview_service_errors';

export interface PreviewServiceClientConfig {
  url?: string;
  /** The client certificate of `xpack.streams.distributor.ssl`: the service takes the same one. */
  ssl: ServiceSslConfig;
}

export interface PreviewServiceClient {
  /** Whether `xpack.streams.preview.url` is set. Without it both calls answer `503`. */
  isConfigured: boolean;
  /** `POST /v1/units/{unitId}/preview/sample`: the records that reach a node of the draft. */
  sample: (params: {
    unitId: string;
    request: UnitPreviewSampleRequest;
    abortSignal?: AbortSignal;
  }) => Promise<UnitPreviewSampleResponse>;
  /** `POST /v1/units/{unitId}/preview/simulate`: what the node's steps do to those records. */
  simulate: (params: {
    unitId: string;
    request: UnitPreviewSimulateRequest;
    abortSignal?: AbortSignal;
  }) => Promise<UnitPreviewSimulateResponse>;
}

const SERVICE_NAME = 'streams-pipeline-preview';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const parseJsonObject = (text: string): Record<string, unknown> | undefined => {
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
};

/**
 * Client for streams-pipeline-preview. It adds nothing of its own: the draft goes out as
 * `unit_yaml`, serialised like a publish and without credentials, and the service's result
 * comes back as it is. The service reads the target from the client certificate.
 */
export const createPreviewServiceClient = ({
  config,
  logger,
  fetchImpl,
}: {
  config: PreviewServiceClientConfig;
  logger: Logger;
  fetchImpl?: ServiceFetch;
}): PreviewServiceClient => {
  const baseUrl = config.url?.replace(/\/$/, '');

  if (!baseUrl) {
    const previewNotConfigured = async (): Promise<never> => {
      const error = previewNotConfiguredError();
      logger.debug(error.message);
      throw error;
    };

    return {
      isConfigured: false,
      sample: previewNotConfigured,
      simulate: previewNotConfigured,
    };
  }

  const { request: sendRequest } = createServiceTransport({
    serviceName: SERVICE_NAME,
    baseUrl,
    ssl: config.ssl ?? {},
    logger,
    fetchImpl,
  });

  const call = async <TResponse>({
    operation,
    unitId,
    body,
    abortSignal,
  }: {
    operation: PreviewOperation;
    unitId: string;
    body: Record<string, unknown>;
    abortSignal?: AbortSignal;
  }): Promise<TResponse> => {
    logger.debug(`Calling pipeline preview ${operation} for Streams unit [${unitId}]`);

    const response = await sendRequest({
      path: `/v1/units/${encodeURIComponent(unitId)}/preview/${operation}`,
      method: 'POST',
      // Fields that were not given are left out, so the service applies its own defaults.
      body: JSON.stringify(body),
      signal: abortSignal,
    });

    if (!response.ok) {
      throw statusErrorFromPreviewResponse(operation, response);
    }

    const result = parseJsonObject(response.text);
    if (!result) {
      throw unreadablePreviewResponseError(operation);
    }

    // The response is the service's contract and is not checked here.
    return result as TResponse;
  };

  return {
    isConfigured: true,
    sample: async ({ unitId, request: { unit, node, signal, limit, cursor }, abortSignal }) =>
      call<UnitPreviewSampleResponse>({
        operation: 'sample',
        unitId,
        body: { unit_yaml: serializeUnitYaml(unit), node, signal, limit, cursor },
        abortSignal,
      }),
    simulate: async ({
      unitId,
      request: { unit, node, signal, records, output_at: outputAt },
      abortSignal,
    }) =>
      call<UnitPreviewSimulateResponse>({
        operation: 'simulate',
        unitId,
        body: { unit_yaml: serializeUnitYaml(unit), node, signal, records, output_at: outputAt },
        abortSignal,
      }),
  };
};
