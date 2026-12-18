/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { EuiInputPopover, useEuiTheme } from '@elastic/eui';
import type { ApplicationStart } from '@kbn/core-application-browser';
import type { HttpSetup } from '@kbn/core-http-browser';
import type { IToasts } from '@kbn/core-notifications-browser';
import { useLoadConnectors } from '../use_load_connectors';
import type { AIConnector } from '../types';
import { useDefaultConnectorSelection } from './use_default_connector_selection';
import { ModelSelectorButton } from './model_selector_button';
import { ModelSelectorHeader } from './model_selector_header';
import { ModelSelectorNotice } from './model_selector_notice';
import { ModelSelectorList } from './model_selector_list';
import { ModelSelectorFooter } from './model_selector_footer';

const NO_CONNECTORS: AIConnector[] = [];
const MODEL_SETTINGS_APP_ID = 'management';
const MODEL_SETTINGS_PATH = '/modelManagement/model_settings';

export interface FeatureModelSelectorProps {
  /** Feature whose configured models are listed. */
  featureId: string;
  http: HttpSetup;
  application: ApplicationStart;
  toasts?: IToasts;
  selectedConnectorId?: string;
  onChange: (connector: AIConnector) => void;
  isDisabled?: boolean;
  fullWidth?: boolean;
  'data-test-subj'?: string;
}

export const FeatureModelSelector = ({
  featureId,
  http,
  application,
  toasts,
  selectedConnectorId,
  onChange,
  isDisabled = false,
  fullWidth = false,
  'data-test-subj': dataTestSubj = 'inferenceModelSelector',
}: FeatureModelSelectorProps) => {
  const { euiTheme } = useEuiTheme();
  const [isPopoverOpen, setIsPopoverOpen] = useState(false);
  const [isNoticeVisible, setIsNoticeVisible] = useState(true);

  const {
    data = NO_CONNECTORS,
    isLoading: isLoadingConnectors,
    isPreviousData,
    soEntryFound,
  } = useLoadConnectors({
    http,
    toasts,
    featureId,
  });

  const isLoading = isLoadingConnectors || isPreviousData;
  const connectors = isPreviousData ? NO_CONNECTORS : data;
  const canManageModels = application.capabilities.searchInferenceEndpoints?.manage === true;
  const manageUrl = canManageModels
    ? application.getUrlForApp(MODEL_SETTINGS_APP_ID, { path: MODEL_SETTINGS_PATH })
    : undefined;

  useDefaultConnectorSelection({
    connectors,
    isLoading,
    selectedConnectorId,
    onChange,
  });

  const hasRecommendedModels = connectors.some(({ isRecommended }) => isRecommended);
  const showSectionHeadings = !soEntryFound && hasRecommendedModels;

  const isUnavailable = isDisabled || isLoading;
  if (isUnavailable && isPopoverOpen) {
    setIsPopoverOpen(false);
  }

  const selectConnector = (connector: AIConnector) => {
    if (connector.id !== selectedConnectorId) {
      onChange(connector);
    }
    setIsPopoverOpen(false);
  };

  return (
    <EuiInputPopover
      input={
        <ModelSelectorButton
          selectedConnector={connectors.find(({ id }) => id === selectedConnectorId)}
          isLoading={isLoading}
          isDisabled={isUnavailable}
          isOpen={isPopoverOpen}
          fullWidth={fullWidth}
          onClick={() => setIsPopoverOpen(!isPopoverOpen)}
          data-test-subj={dataTestSubj}
        />
      }
      isOpen={isPopoverOpen}
      closePopover={() => setIsPopoverOpen(false)}
      panelPaddingSize="none"
      fullWidth={fullWidth}
      panelMinWidth={euiTheme.base * 25}
      data-test-subj={dataTestSubj}
    >
      <ModelSelectorHeader manageUrl={manageUrl} data-test-subj={dataTestSubj} />
      {isNoticeVisible && (
        <ModelSelectorNotice
          onDismiss={() => setIsNoticeVisible(false)}
          data-test-subj={dataTestSubj}
        />
      )}
      <ModelSelectorList
        connectors={connectors}
        selectedConnectorId={selectedConnectorId}
        showSectionHeadings={showSectionHeadings}
        onSelect={selectConnector}
        data-test-subj={dataTestSubj}
      />
      <ModelSelectorFooter />
    </EuiInputPopover>
  );
};
