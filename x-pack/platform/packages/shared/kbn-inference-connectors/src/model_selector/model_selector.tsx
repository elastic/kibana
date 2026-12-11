/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import type { EuiSelectableOption } from '@elastic/eui';
import {
  EuiButton,
  EuiInputPopover,
  EuiLoadingSpinner,
  EuiSelectable,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { AIConnector } from '../types';

export interface ModelSelectorProps {
  /** Connectors to list, shown in the order given. */
  connectors: AIConnector[];
  selectedConnectorId?: string;
  onChange: (connector: AIConnector) => void;
  isLoading?: boolean;
  isDisabled?: boolean;
  fullWidth?: boolean;
  'data-test-subj'?: string;
}

export const ModelSelector = ({
  connectors,
  selectedConnectorId,
  onChange,
  isLoading = false,
  isDisabled = false,
  fullWidth = false,
  'data-test-subj': dataTestSubj = 'inferenceModelSelector',
}: ModelSelectorProps) => {
  const { euiTheme } = useEuiTheme();
  const [isPopoverOpen, setIsPopoverOpen] = useState(false);

  const isUnavailable = isDisabled || isLoading;
  const selectedConnector = connectors.find(({ id }) => id === selectedConnectorId);

  const options = useMemo<EuiSelectableOption[]>(
    () =>
      connectors.map(({ id, name }) => ({
        key: id,
        label: name,
        checked: id === selectedConnectorId ? 'on' : undefined,
        'data-test-subj': `${dataTestSubj}Option-${id}`,
      })),
    [connectors, selectedConnectorId, dataTestSubj]
  );

  const input = (
    <EuiButton
      iconType="chevronSingleDown"
      iconSide="right"
      size="s"
      color="text"
      fullWidth={fullWidth}
      isDisabled={isUnavailable}
      onClick={() => setIsPopoverOpen((isOpen) => !isOpen)}
      data-test-subj={`${dataTestSubj}Button`}
    >
      {isLoading ? (
        <EuiLoadingSpinner size="s" data-test-subj={`${dataTestSubj}Loading`} />
      ) : (
        (selectedConnector?.name ??
        i18n.translate('inferenceConnectors.modelSelector.placeholderLabel', {
          defaultMessage: 'Select a model',
        }))
      )}
    </EuiButton>
  );

  return (
    <EuiInputPopover
      input={input}
      isOpen={isPopoverOpen && !isUnavailable}
      closePopover={() => setIsPopoverOpen(false)}
      panelPaddingSize="none"
      fullWidth={fullWidth}
      panelMinWidth={euiTheme.base * 20}
      data-test-subj={dataTestSubj}
    >
      <EuiSelectable
        aria-label={i18n.translate('inferenceConnectors.modelSelector.selectableAriaLabel', {
          defaultMessage: 'Select a model',
        })}
        singleSelection="always"
        options={options}
        onChange={(_options, _event, changedOption) => {
          const connector = connectors.find(({ id }) => id === changedOption.key);
          if (connector && connector.id !== selectedConnectorId) {
            onChange(connector);
          }
          setIsPopoverOpen(false);
        }}
        emptyMessage={i18n.translate('inferenceConnectors.modelSelector.emptyMessage', {
          defaultMessage: 'No models available',
        })}
        data-test-subj={`${dataTestSubj}List`}
      >
        {(list) => list}
      </EuiSelectable>
    </EuiInputPopover>
  );
};
