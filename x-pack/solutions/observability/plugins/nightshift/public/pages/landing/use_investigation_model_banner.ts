/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback } from 'react';
import useLocalStorage from 'react-use/lib/useLocalStorage';
import { useConnectorById, useLoadConnectors } from '@kbn/inference-connectors';
import {
  NIGHTSHIFT_DEFAULT_MODELS,
  NIGHTSHIFT_INVESTIGATION_INFERENCE_FEATURE_ID,
} from '@kbn/significant-events-schema';
import { useKibana } from '../../hooks/use_kibana';

const getDismissedStorageKey = (basePath: string): string =>
  `nightshift.investigationModelBanner.dismissed:${basePath || 'default'}`;

export interface InvestigationModelBannerState {
  isVisible: boolean;
  /** Display name of the model configured for the investigation step. */
  configuredModelName?: string;
  /** Display name of the model Nightshift investigations are tuned for. */
  recommendedModelName: string;
  dismiss: () => void;
}

/**
 * Shows a dismissible warning while the Feature settings page runs investigations on a model other
 * than the one Nightshift is tuned for. Dismissing hides it until another model is picked.
 */
export const useInvestigationModelBanner = (): InvestigationModelBannerState => {
  const { http } = useKibana().services;
  const { data: connectors = [], soEntryFound } = useLoadConnectors({
    http,
    featureId: NIGHTSHIFT_INVESTIGATION_INFERENCE_FEATURE_ID,
  });
  const [dismissedModelId, setDismissedModelId] = useLocalStorage<string>(
    getDismissedStorageKey(http.basePath.get())
  );

  const recommendedModelId = NIGHTSHIFT_DEFAULT_MODELS.investigation;
  // Without a saved entry the step runs on its only recommended model. "Default connector only"
  // never reports a saved entry; the default connector only banner covers that case.
  const [configuredModel] = soEntryFound ? connectors : [];
  const configuredModelId = configuredModel?.id;
  const usesOtherModel =
    configuredModelId !== undefined && configuredModelId !== recommendedModelId;
  // A saved entry lists only the configured models, so the recommended one is looked up on its own.
  const { data: recommendedModel } = useConnectorById({
    http,
    connectorId: usesOtherModel ? recommendedModelId : undefined,
  });

  const dismiss = useCallback(() => {
    if (configuredModelId) {
      setDismissedModelId(configuredModelId);
    }
  }, [configuredModelId, setDismissedModelId]);

  return {
    isVisible: usesOtherModel && configuredModelId !== dismissedModelId,
    configuredModelName: configuredModel?.name,
    recommendedModelName: recommendedModel?.name ?? recommendedModelId,
    dismiss,
  };
};
