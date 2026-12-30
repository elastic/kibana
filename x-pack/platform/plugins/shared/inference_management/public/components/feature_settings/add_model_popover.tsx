/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { css } from '@emotion/react';
import { EuiButtonEmpty, EuiIcon, EuiPopover, EuiSelectable } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { EuiSelectableOption } from '@elastic/eui';
import { InferenceConnectorType, isTemplateRequiredConnector } from '@kbn/inference-common';
import type { InferenceConnector, InferenceTaskType } from '@kbn/inference-common';
import { useConnectors } from '../../hooks/use_connectors';
import { isConnectorUnavailableUnderRegionPolicy } from '../../utils/is_unavailable_under_region_policy';
import { getConnectorIcon } from '../../utils/connector_display';
import { ModelStatusBadge } from '../model_status/model_status_badge';
import { getModelStatus } from '../../utils/eis_utils';
import { EisModelStatus } from '../../types';

const getConnectorTaskType = (connector: InferenceConnector): string => {
  if (connector.isInferenceEndpoint) {
    const fromConfig = connector.config?.taskType;
    if (typeof fromConfig === 'string' && fromConfig.length > 0) {
      return fromConfig;
    }
  }
  if (
    connector.type === InferenceConnectorType.OpenAI ||
    connector.type === InferenceConnectorType.Bedrock ||
    connector.type === InferenceConnectorType.Gemini
  ) {
    return 'chat_completion';
  }
  return '';
};

interface AddModelPopoverProps {
  existingEndpointIds: string[];
  onAdd: (endpointId: string) => void;
  /** When set, only connectors compatible with this inference task type are listed. */
  taskType?: InferenceTaskType;
  panelWidth?: number;
  /**
   * When true, the list contains only endpoints with
   * `capabilities.templates.policy: required`. Otherwise those endpoints are hidden.
   */
  allowTemplateRequiredModels?: boolean;
}

export const AddModelPopover: React.FC<AddModelPopoverProps> = ({
  existingEndpointIds,
  onAdd,
  taskType,
  panelWidth,
  allowTemplateRequiredModels = false,
}) => {
  const { data: connectors = [], isLoading, isError } = useConnectors(taskType);
  const [isOpen, setIsOpen] = useState(false);

  const options: EuiSelectableOption[] = useMemo(() => {
    const existingSet = new Set(existingEndpointIds);
    const available = connectors.filter((connector) => {
      if (existingSet.has(connector.connectorId)) {
        return false;
      }
      if (isConnectorUnavailableUnderRegionPolicy(connector)) {
        return false;
      }
      const templateRequired = isTemplateRequiredConnector(connector);
      if (allowTemplateRequiredModels !== templateRequired) {
        return false;
      }
      if (!taskType) {
        return true;
      }
      return getConnectorTaskType(connector) === taskType;
    });

    const nameToCount = connectors.reduce<Map<string, number>>((acc, connector) => {
      acc.set(connector.name, (acc.get(connector.name) ?? 0) + 1);
      return acc;
    }, new Map());

    return available.map((connector) => {
      const count = nameToCount.get(connector.name) ?? 1;
      const label = count > 1 ? `${connector.name} (${connector.connectorId})` : connector.name;
      const status = getModelStatus(connector.metadata);
      const isDeprecated =
        status === EisModelStatus.Deprecated || status === EisModelStatus.DeprecatedEOL;
      return {
        label,
        key: connector.connectorId,
        'data-test-subj': `add-model-option-${connector.connectorId}`,
        prepend: <EuiIcon type={getConnectorIcon(connector)} size="s" aria-hidden />,
        disabled: status === EisModelStatus.DeprecatedEOL,
        append: isDeprecated ? (
          <ModelStatusBadge
            id={connector.connectorId}
            status={status}
            metadata={connector.metadata}
            iconOnly
          />
        ) : undefined,
      };
    });
  }, [allowTemplateRequiredModels, connectors, existingEndpointIds, taskType]);

  const handleChange = useCallback(
    (newOptions: EuiSelectableOption[]) => {
      const selected = newOptions.find((opt) => opt.checked === 'on');
      if (selected?.key) {
        onAdd(selected.key);
        setIsOpen(false);
      }
    },
    [onAdd]
  );

  return (
    <EuiPopover
      aria-label={i18n.translate('xpack.searchInferenceEndpoints.settings.addModel.ariaLabel', {
        defaultMessage: 'Model selection',
      })}
      button={
        <EuiButtonEmpty
          iconType="plusCircle"
          onClick={() => setIsOpen((prev) => !prev)}
          size="s"
          data-test-subj="add-model-button"
          color="text"
        >
          {i18n.translate('xpack.searchInferenceEndpoints.settings.addModel', {
            defaultMessage: 'Add a model',
          })}
        </EuiButtonEmpty>
      }
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      panelPaddingSize="s"
      anchorPosition="downLeft"
      panelProps={
        panelWidth
          ? {
              css: css`
                width: ${panelWidth}px;
              `,
            }
          : undefined
      }
    >
      <EuiSelectable
        options={options}
        onChange={handleChange}
        singleSelection
        searchable
        data-test-subj="add-model-selectable"
        isLoading={isLoading}
        errorMessage={
          isError && !connectors.length
            ? i18n.translate('xpack.searchInferenceEndpoints.settings.addModel.loadError', {
                defaultMessage: 'Unable to load models',
              })
            : undefined
        }
        searchProps={{
          placeholder: i18n.translate('xpack.searchInferenceEndpoints.settings.addModel.search', {
            defaultMessage: 'Search models...',
          }),
          'data-test-subj': 'add-model-search',
        }}
        listProps={{ bordered: false, showIcons: false }}
        height={300}
      >
        {(list, search) => (
          <>
            {search}
            {list}
          </>
        )}
      </EuiSelectable>
    </EuiPopover>
  );
};
