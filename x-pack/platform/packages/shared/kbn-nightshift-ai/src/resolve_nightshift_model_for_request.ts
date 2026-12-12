/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart, KibanaRequest } from '@kbn/core/server';
import type { InferenceServerStart } from '@kbn/inference-plugin/server';
import { GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR_DEFAULT_ONLY } from '@kbn/management-settings-ids';
import {
  NIGHTSHIFT_INFERENCE_FEATURE_IDS,
  type NightshiftModelStep,
} from '@kbn/significant-events-schema';
import { resolveNightshiftModel } from './resolve_nightshift_model';

type ModelCoreServices = Pick<CoreStart, 'savedObjects' | 'uiSettings'>;

/**
 * The part of the `searchInferenceEndpoints` start contract that resolves the models of an
 * inference feature (Feature settings page override, else its recommended models).
 */
export interface NightshiftInferenceFeatureEndpoints {
  features: { get: (featureId: string) => object | undefined };
  endpoints: {
    getForFeature: (
      featureId: string,
      request: KibanaRequest,
      opts?: { onlyReturnConfigured?: boolean }
    ) => Promise<{ endpoints: Array<{ connectorId: string }> }>;
  };
}

export interface ResolveNightshiftModelForRequestOptions extends ModelCoreServices {
  request: KibanaRequest;
  inference: InferenceServerStart;
  /** Without it, or when the step's feature is not registered, the code-owned model list is used. */
  searchInferenceEndpoints?: NightshiftInferenceFeatureEndpoints;
  step: NightshiftModelStep;
  requestedId?: string;
  roundConnectorId?: string;
  onFallback?: (reason: Error) => void;
}

/**
 * Returns the ordered, existing models configured for a Nightshift step on the Feature settings
 * page, or `undefined` when the step's inference feature is not registered.
 */
export const getNightshiftConfiguredModels = async ({
  request,
  searchInferenceEndpoints,
  step,
}: {
  request: KibanaRequest;
  searchInferenceEndpoints?: NightshiftInferenceFeatureEndpoints;
  step: NightshiftModelStep;
}): Promise<string[] | undefined> => {
  const featureId = NIGHTSHIFT_INFERENCE_FEATURE_IDS[step];
  if (!searchInferenceEndpoints?.features.get(featureId)) {
    return undefined;
  }
  // The feature resolution already applies the "Default connector only" setting.
  const { endpoints } = await searchInferenceEndpoints.endpoints.getForFeature(featureId, request, {
    onlyReturnConfigured: true,
  });
  return endpoints.map(({ connectorId }) => connectorId);
};

export const isNightshiftDefaultConnectorOnly = async ({
  request,
  savedObjects,
  uiSettings,
}: { request: KibanaRequest } & ModelCoreServices): Promise<boolean> => {
  const savedObjectsClient = savedObjects.getScopedClient(request);
  const uiSettingsClient = uiSettings.asScopedToClient(savedObjectsClient);
  return uiSettingsClient.get<boolean>(GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR_DEFAULT_ONLY, {
    request,
  });
};

/** Resolves the model of a Nightshift step for a request, honoring the Feature settings page. */
export const resolveNightshiftModelForRequest = async ({
  request,
  inference,
  searchInferenceEndpoints,
  savedObjects,
  uiSettings,
  step,
  requestedId,
  roundConnectorId,
  onFallback,
}: ResolveNightshiftModelForRequestOptions): Promise<string> => {
  let defaultConnectorOnly: Promise<boolean> | undefined;
  const isDefaultConnectorOnly = () => {
    defaultConnectorOnly ??= isNightshiftDefaultConnectorOnly({
      request,
      savedObjects,
      uiSettings,
    });
    return defaultConnectorOnly;
  };

  return resolveNightshiftModel({
    step,
    requestedId,
    roundConnectorId,
    validateConnector: async (connectorId) => ({
      connectorId: (await inference.getConnectorById(connectorId, request)).connectorId,
    }),
    isDefaultConnectorOnly,
    getConfiguredModels: async () => {
      const configuredModels = await getNightshiftConfiguredModels({
        request,
        searchInferenceEndpoints,
        step,
      });
      if (configuredModels) {
        return configuredModels;
      }
      if (await isDefaultConnectorOnly()) {
        const defaultConnector = await inference.getDefaultConnector(request);
        return defaultConnector ? [defaultConnector.connectorId] : [];
      }
      return undefined;
    },
    onFallback,
  });
};
