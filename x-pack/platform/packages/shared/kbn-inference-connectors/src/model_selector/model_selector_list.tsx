/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import type { EuiSelectableOption } from '@elastic/eui';
import { EuiIcon, EuiPanel, EuiSelectable } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { AIConnector } from '../types';
import { getModelIcon } from './get_model_icon';

interface ModelSelectorListProps {
  connectors: AIConnector[];
  selectedConnectorId?: string;
  showSectionHeadings: boolean;
  onSelect: (connector: AIConnector) => void;
  'data-test-subj': string;
}

export const ModelSelectorList = ({
  connectors,
  selectedConnectorId,
  showSectionHeadings,
  onSelect,
  'data-test-subj': dataTestSubj,
}: ModelSelectorListProps) => {
  const [searchValue, setSearchValue] = useState('');

  const options = useMemo<EuiSelectableOption[]>(() => {
    const normalizedSearch = searchValue.trim().toLowerCase();
    const matchingConnectors = connectors.filter(({ name }) =>
      name.toLowerCase().includes(normalizedSearch)
    );

    const toSection = (
      label: string,
      sectionId: string,
      sectionConnectors: AIConnector[]
    ): EuiSelectableOption[] => {
      const sectionOptions = sectionConnectors.map((connector) => ({
        key: connector.id,
        label: connector.name,
        checked: connector.id === selectedConnectorId ? ('on' as const) : undefined,
        prepend: <EuiIcon type={getModelIcon(connector)} aria-hidden={true} />,
        'data-test-subj': `${dataTestSubj}Option-${connector.id}`,
      }));
      if (!showSectionHeadings || sectionOptions.length === 0) {
        return sectionOptions;
      }
      return [
        {
          key: `section-${sectionId}`,
          label,
          isGroupLabel: true,
          'data-test-subj': `${dataTestSubj}Section-${sectionId}`,
        },
        ...sectionOptions,
      ];
    };

    return [
      ...toSection(
        i18n.translate('inferenceConnectors.modelSelector.recommendedSectionLabel', {
          defaultMessage: 'Recommended',
        }),
        'recommended',
        matchingConnectors.filter(({ isRecommended }) => isRecommended)
      ),
      ...toSection(
        i18n.translate('inferenceConnectors.modelSelector.otherSectionLabel', {
          defaultMessage: 'Other',
        }),
        'other',
        matchingConnectors.filter(({ isRecommended }) => !isRecommended)
      ),
    ];
  }, [connectors, dataTestSubj, searchValue, selectedConnectorId, showSectionHeadings]);

  return (
    <EuiSelectable
      aria-label={i18n.translate('inferenceConnectors.modelSelector.selectableAriaLabel', {
        defaultMessage: 'Select a model',
      })}
      searchable
      isPreFiltered
      searchProps={{
        value: searchValue,
        onChange: setSearchValue,
        placeholder: i18n.translate('inferenceConnectors.modelSelector.searchPlaceholder', {
          defaultMessage: 'Search models',
        }),
        'data-test-subj': `${dataTestSubj}Search`,
      }}
      singleSelection="always"
      options={options}
      onChange={(_options, _event, changedOption) => {
        const connector = connectors.find(({ id }) => id === changedOption.key);
        if (connector) {
          onSelect(connector);
        }
      }}
      emptyMessage={i18n.translate('inferenceConnectors.modelSelector.emptyMessage', {
        defaultMessage: 'No models available',
      })}
      noMatchesMessage={i18n.translate('inferenceConnectors.modelSelector.noMatchesMessage', {
        defaultMessage: 'No models match your search',
      })}
      data-test-subj={`${dataTestSubj}List`}
    >
      {(list, search) => (
        <>
          <EuiPanel color="transparent" hasBorder={false} paddingSize="s">
            {search}
          </EuiPanel>
          {list}
        </>
      )}
    </EuiSelectable>
  );
};
