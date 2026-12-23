/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButton, EuiLoadingSpinner } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { AIConnector } from '../types';

interface ModelSelectorButtonProps {
  selectedConnector?: AIConnector;
  isLoading: boolean;
  isDisabled: boolean;
  isOpen: boolean;
  fullWidth: boolean;
  onClick: () => void;
  'data-test-subj': string;
}

export const ModelSelectorButton = ({
  selectedConnector,
  isLoading,
  isDisabled,
  isOpen,
  fullWidth,
  onClick,
  'data-test-subj': dataTestSubj,
}: ModelSelectorButtonProps) => {
  const placeholderLabel = i18n.translate('inferenceConnectors.modelSelector.placeholderLabel', {
    defaultMessage: 'Select a model',
  });

  return (
    <EuiButton
      iconType="chevronSingleDown"
      iconSide="right"
      size="s"
      color="text"
      fullWidth={fullWidth}
      isDisabled={isDisabled}
      onClick={onClick}
      aria-label={
        selectedConnector
          ? i18n.translate('inferenceConnectors.modelSelector.buttonAriaLabel', {
              defaultMessage: 'Select a model, current model: {modelName}',
              values: { modelName: selectedConnector.name },
            })
          : placeholderLabel
      }
      aria-expanded={isOpen}
      data-test-subj={`${dataTestSubj}Button`}
    >
      {isLoading ? (
        <EuiLoadingSpinner size="s" data-test-subj={`${dataTestSubj}Loading`} />
      ) : (
        (selectedConnector?.name ?? placeholderLabel)
      )}
    </EuiButton>
  );
};
