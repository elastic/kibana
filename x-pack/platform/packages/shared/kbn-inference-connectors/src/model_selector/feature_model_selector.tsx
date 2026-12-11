/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { HttpSetup } from '@kbn/core-http-browser';
import type { IToasts } from '@kbn/core-notifications-browser';
import { useLoadConnectors } from '../use_load_connectors';
import type { AIConnector } from '../types';
import { ModelSelector, type ModelSelectorProps } from './model_selector';
import { useDefaultConnectorSelection } from './use_default_connector_selection';

const NO_CONNECTORS: AIConnector[] = [];

export interface FeatureModelSelectorProps extends Omit<
  ModelSelectorProps,
  'connectors' | 'isLoading'
> {
  /** Feature whose configured models are listed. */
  featureId: string;
  http: HttpSetup;
  toasts?: IToasts;
}

export const FeatureModelSelector = ({
  featureId,
  http,
  toasts,
  selectedConnectorId,
  onChange,
  ...modelSelectorProps
}: FeatureModelSelectorProps) => {
  const {
    data = NO_CONNECTORS,
    isLoading,
    isPreviousData,
  } = useLoadConnectors({
    http,
    toasts,
    featureId,
  });

  const isLoadingFeature = isLoading || isPreviousData;
  const connectors = isPreviousData ? NO_CONNECTORS : data;

  useDefaultConnectorSelection({
    connectors,
    isLoading: isLoadingFeature,
    selectedConnectorId,
    onChange,
  });

  return (
    <ModelSelector
      connectors={connectors}
      isLoading={isLoadingFeature}
      selectedConnectorId={selectedConnectorId}
      onChange={onChange}
      {...modelSelectorProps}
    />
  );
};
