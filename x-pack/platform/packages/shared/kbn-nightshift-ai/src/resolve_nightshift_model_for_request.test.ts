/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { createInferenceRequestError } from '@kbn/inference-common';
import type { InferenceServerStart } from '@kbn/inference-plugin/server';
import { GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR_DEFAULT_ONLY } from '@kbn/management-settings-ids';
import {
  NIGHTSHIFT_DEFAULT_MODELS,
  NIGHTSHIFT_INFERENCE_FEATURE_IDS,
  NightshiftModelNotFoundError,
} from '@kbn/significant-events-schema';
import {
  resolveNightshiftModelForRequest,
  type NightshiftInferenceFeatureEndpoints,
} from './resolve_nightshift_model_for_request';

const request = {} as KibanaRequest;
const getConnectorById = jest.fn(async (connectorId: string) => ({ connectorId }));
const getClient = jest.fn();
const getDefaultConnector = jest.fn();
const inference = {
  getClient,
  getDefaultConnector,
  getConnectorById,
} as unknown as InferenceServerStart;
const getSetting = jest.fn().mockResolvedValue(false);
const savedObjects = { getScopedClient: jest.fn().mockReturnValue({}) } as never;
const uiSettings = {
  asScopedToClient: jest.fn().mockReturnValue({ get: getSetting }),
} as never;

const getFeature = jest.fn();
const getForFeature = jest.fn();
const searchInferenceEndpoints: NightshiftInferenceFeatureEndpoints = {
  features: { get: getFeature },
  endpoints: { getForFeature },
};

beforeEach(() => {
  jest.clearAllMocks();
  getSetting.mockResolvedValue(false);
  getConnectorById.mockImplementation(async (connectorId: string) => ({ connectorId }));
  getFeature.mockReturnValue({});
  getForFeature.mockResolvedValue({
    endpoints: [{ connectorId: 'configured-model' }, { connectorId: 'fallback-model' }],
  });
});

it('uses the first model configured for the step on the Feature settings page', async () => {
  await expect(
    resolveNightshiftModelForRequest({
      request,
      inference,
      searchInferenceEndpoints,
      savedObjects,
      uiSettings,
      step: 'kiExtraction',
    })
  ).resolves.toBe('configured-model');

  expect(getForFeature).toHaveBeenCalledWith(
    NIGHTSHIFT_INFERENCE_FEATURE_IDS.kiExtraction,
    request,
    { onlyReturnConfigured: true }
  );
  expect(getConnectorById).not.toHaveBeenCalled();
  expect(getClient).not.toHaveBeenCalled();
});

it('uses the code-owned default when the step feature is not registered', async () => {
  getFeature.mockReturnValue(undefined);

  await expect(
    resolveNightshiftModelForRequest({
      request,
      inference,
      searchInferenceEndpoints,
      savedObjects,
      uiSettings,
      step: 'kiExtraction',
    })
  ).resolves.toBe(NIGHTSHIFT_DEFAULT_MODELS.kiExtraction);

  expect(getForFeature).not.toHaveBeenCalled();
  expect(getConnectorById).toHaveBeenCalledWith(NIGHTSHIFT_DEFAULT_MODELS.kiExtraction, request);
});

it('returns the canonical connector ID for a strict override', async () => {
  getConnectorById.mockResolvedValue({ connectorId: 'canonical-model' });

  await expect(
    resolveNightshiftModelForRequest({
      request,
      inference,
      searchInferenceEndpoints,
      savedObjects,
      uiSettings,
      step: 'discovery',
      requestedId: 'model-alias',
    })
  ).resolves.toBe('canonical-model');
  expect(getConnectorById).toHaveBeenCalledWith('model-alias', request);
  expect(getSetting).toHaveBeenCalledWith(GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR_DEFAULT_ONLY, {
    request,
  });
});

it('falls back to the configured model when the round model is missing', async () => {
  getConnectorById.mockRejectedValue(createInferenceRequestError('not found', 404));
  const onFallback = jest.fn();

  await expect(
    resolveNightshiftModelForRequest({
      request,
      inference,
      searchInferenceEndpoints,
      savedObjects,
      uiSettings,
      step: 'investigation',
      roundConnectorId: 'removed-round-model',
      onFallback,
    })
  ).resolves.toBe('configured-model');

  expect(onFallback).toHaveBeenCalledWith(new NightshiftModelNotFoundError('removed-round-model'));
});

it('uses the platform default instead of an override when default-only is on', async () => {
  getSetting.mockResolvedValue(true);
  getForFeature.mockResolvedValue({ endpoints: [{ connectorId: 'platform-default' }] });

  await expect(
    resolveNightshiftModelForRequest({
      request,
      inference,
      searchInferenceEndpoints,
      savedObjects,
      uiSettings,
      step: 'discovery',
      requestedId: 'requested-model',
    })
  ).resolves.toBe('platform-default');
  expect(getConnectorById).not.toHaveBeenCalled();
});

it('uses the platform default when default-only is on and the registry is unavailable', async () => {
  getSetting.mockResolvedValue(true);
  getDefaultConnector.mockResolvedValue({ connectorId: 'platform-default' });

  await expect(
    resolveNightshiftModelForRequest({
      request,
      inference,
      savedObjects,
      uiSettings,
      step: 'discovery',
    })
  ).resolves.toBe('platform-default');
  expect(getDefaultConnector).toHaveBeenCalledWith(request);
  expect(getConnectorById).not.toHaveBeenCalled();
});
