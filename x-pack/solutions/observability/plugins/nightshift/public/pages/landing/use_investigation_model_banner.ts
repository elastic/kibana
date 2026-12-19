/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback } from 'react';
import useLocalStorage from 'react-use/lib/useLocalStorage';
import { useConnectorById, useLoadConnectors, type AIConnector } from '@kbn/inference-connectors';
import {
  NIGHTSHIFT_DEFAULT_MODELS,
  NIGHTSHIFT_INVESTIGATION_INFERENCE_FEATURE_ID,
} from '@kbn/significant-events-schema';
import { useKibana } from '../../hooks/use_kibana';

const getDismissedStorageKey = (basePath: string): string =>
  `nightshift.investigationModelBanner.dismissed:${basePath || 'default'}`;

/**
 * Why investigations have no usable model to run on:
 * - `recommendedModelUnavailable`: no model is picked on the Feature settings page and the model
 *   Nightshift is tuned for does not exist or the region policy blocks it.
 * - `configuredModelUnavailable`: none of the models picked on the Feature settings page exist, or
 *   the region policy blocks the one investigations run on (the first existing one).
 */
export type InvestigationModelUnavailableReason =
  | 'recommendedModelUnavailable'
  | 'configuredModelUnavailable';

export interface InvestigationModelBannerState {
  isVisible: boolean;
  /**
   * Set while investigations have no usable model to run on, so they fail. Otherwise the banner
   * warns that investigations run on a model other than the recommended one.
   */
  unavailableReason?: InvestigationModelUnavailableReason;
  /** Display name of the model configured for the investigation step. */
  configuredModelName?: string;
  /** Display name of the model Nightshift investigations are tuned for (its id when it does not exist). */
  recommendedModelName: string;
  dismiss: () => void;
}

// A region-denied endpoint still exists, but every call to it fails.
const isUsable = (model?: AIConnector): boolean =>
  model !== undefined && model.metadata?.denied_by_region_policy !== true;

const getUnavailableReason = ({
  areConnectorsLoaded,
  soEntryFound,
  configuredModel,
  isRecommendedModelLoaded,
  recommendedModel,
}: {
  areConnectorsLoaded: boolean;
  soEntryFound: boolean;
  configuredModel?: AIConnector;
  isRecommendedModelLoaded: boolean;
  recommendedModel?: AIConnector;
}): InvestigationModelUnavailableReason | undefined => {
  if (!areConnectorsLoaded) {
    return undefined;
  }
  // A saved entry lists only the configured models that exist; investigations run on the first.
  if (soEntryFound) {
    return isUsable(configuredModel) ? undefined : 'configuredModelUnavailable';
  }
  return isRecommendedModelLoaded && !isUsable(recommendedModel)
    ? 'recommendedModelUnavailable'
    : undefined;
};

/**
 * Shows a dismissible banner about the investigation model: an error while investigations have no
 * usable model to run on, else a warning while the Feature settings page runs them on a model
 * other than the one Nightshift is tuned for. Dismissing hides it until the situation changes.
 */
export const useInvestigationModelBanner = (): InvestigationModelBannerState => {
  const { http } = useKibana().services;
  const {
    data: connectors = [],
    isSuccess: areConnectorsLoaded,
    soEntryFound,
  } = useLoadConnectors({
    http,
    featureId: NIGHTSHIFT_INVESTIGATION_INFERENCE_FEATURE_ID,
  });
  const [dismissedKey, setDismissedKey] = useLocalStorage<string>(
    getDismissedStorageKey(http.basePath.get())
  );

  const recommendedModelId = NIGHTSHIFT_DEFAULT_MODELS.investigation;
  // Without a saved entry the step runs on its only recommended model. "Default connector only"
  // never reports a saved entry; the default connector only banner covers that case.
  const [configuredModel] = soEntryFound ? connectors : [];
  const configuredModelId = configuredModel?.id;
  const usesOtherModel =
    configuredModelId !== undefined && configuredModelId !== recommendedModelId;
  // The recommended model is looked up on its own: a saved entry lists only the configured models,
  // and "Default connector only" lists just the default connector. A missing model resolves to
  // `undefined`.
  const { data: recommendedModel, isSuccess: isRecommendedModelLoaded } = useConnectorById({
    http,
    connectorId:
      usesOtherModel || (areConnectorsLoaded && !soEntryFound) ? recommendedModelId : undefined,
  });

  const unavailableReason = getUnavailableReason({
    areConnectorsLoaded,
    soEntryFound,
    configuredModel,
    isRecommendedModelLoaded,
    recommendedModel,
  });
  // The error is keyed by its reason and model, the other-model warning by the configured model.
  const unavailableKey =
    unavailableReason &&
    `unavailable:${unavailableReason}:${configuredModelId ?? recommendedModelId}`;
  const bannerKey = unavailableKey ?? (usesOtherModel ? configuredModelId : undefined);

  const dismiss = useCallback(() => {
    if (bannerKey) {
      setDismissedKey(bannerKey);
    }
  }, [bannerKey, setDismissedKey]);

  return {
    isVisible: bannerKey !== undefined && bannerKey !== dismissedKey,
    unavailableReason,
    configuredModelName: configuredModel?.name,
    recommendedModelName: recommendedModel?.name ?? recommendedModelId,
    dismiss,
  };
};
