/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import React, { useEffect, useState } from 'react';

import { useLocation, useParams } from 'react-router-dom';

import { useActions, useValues } from 'kea';

import type { EuiComboBoxOptionOption } from '@elastic/eui';
import {
  EuiButton,
  EuiComboBox,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiHorizontalRule,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';

import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';

import type { Connector } from '@kbn/search-connectors';
import { MANAGED_CONNECTOR_INDEX_PREFIX } from '@kbn/search-connectors';

import { AiButton } from '@kbn/shared-ux-ai-components';
import { useKibanaContextForPlugin } from '../../utils/use_kibana';
import { AttachIndexLogic } from './attach_index_logic';
import { Status } from '../../../common/types/api';
import { FetchAvailableIndicesAPILogic } from '../../api/index/fetch_available_indices_api_logic';
import { formatApiName } from '../../utils/format_api_name';

const CREATE_NEW_INDEX_GROUP_LABEL = i18n.translate(
  'xpack.contentConnectors.attachIndexBox.optionsGroup.createNewIndex',
  {
    defaultMessage: 'Create new index',
  }
);

const SELECT_EXISTING_INDEX_GROUP_LABEL = i18n.translate(
  'xpack.contentConnectors.attachIndexBox.optionsGroup.selectExistingIndex',
  {
    defaultMessage: 'Select existing index',
  }
);

export interface AttachIndexBoxProps {
  connector: Connector;
}

export const AttachIndexBox: React.FC<AttachIndexBoxProps> = ({ connector }) => {
  const {
    services: { http },
  } = useKibanaContextForPlugin();
  const { indexName } = useParams<{ indexName: string }>();
  const { createIndex, attachIndex, setConnector, checkIndexExists } = useActions(
    AttachIndexLogic({ http })
  );
  const {
    isLoading: isSaveLoading,
    isExistLoading,
    indexExists,
    createApiError,
    attachApiError,
  } = useValues(AttachIndexLogic({ http }));

  const { makeRequest } = useActions(FetchAvailableIndicesAPILogic);
  const { data, status } = useValues(FetchAvailableIndicesAPILogic);
  const isLoading = [Status.IDLE, Status.LOADING].includes(status);

  // Helper function to remove the managed connector index prefix from the index name
  const removePrefixConnectorIndex = (connectorIndexName: string) => {
    if (!connector.is_native) {
      return connectorIndexName;
    }
    if (connectorIndexName.startsWith(MANAGED_CONNECTOR_INDEX_PREFIX)) {
      return connectorIndexName.substring(MANAGED_CONNECTOR_INDEX_PREFIX.length);
    }
    return connectorIndexName;
  };

  // Helper function to add the managed connector index prefix to the index name
  const prefixConnectorIndex = (connectorIndexName: string) => {
    if (!connector.is_native) {
      return connectorIndexName;
    }
    if (connectorIndexName.startsWith(MANAGED_CONNECTOR_INDEX_PREFIX)) {
      return connectorIndexName;
    }
    return `${MANAGED_CONNECTOR_INDEX_PREFIX}${connectorIndexName}`;
  };

  const [query, setQuery] = useState<{
    isFullMatch: boolean;
    searchValue: string;
  }>();
  const sanitizedNameWithoutPrefix = formatApiName(connector.name);
  const [sanitizedName, setSanitizedName] = useState<string>(
    prefixConnectorIndex(sanitizedNameWithoutPrefix)
  );
  const [selectedIndex, setSelectedIndex] = useState<
    { label: string; shouldCreate?: boolean } | undefined
  >(
    // For managed connectors, the index name should be displayed without prefix
    // As `content-` is fixed UI element
    connector.index_name
      ? {
          label: removePrefixConnectorIndex(connector.index_name),
        }
      : undefined
  );

  const onSave = () => {
    if (!selectedIndex) return;
    // Always attach and/or create prefixed index for managed connectors
    const prefixedIndex = prefixConnectorIndex(selectedIndex.label);
    if (selectedIndex.shouldCreate) {
      createIndex({
        indexName: prefixedIndex,
        language: null,
        http,
      });
    } else if (connector.index_name !== prefixedIndex) {
      attachIndex({
        connectorId: connector.id,
        indexName: prefixedIndex,
        http,
      });
    }
  };

  // For managed connectors ensure that only prefixed indices are displayed in the dropdown
  // This takes care of the initial component state where all indices could be displayed briefly
  const options: Array<EuiComboBoxOptionOption<string>> = isLoading
    ? []
    : (data?.indexNames
        .filter((name) => !connector.is_native || name.startsWith(MANAGED_CONNECTOR_INDEX_PREFIX))
        .map((name) => ({
          label: name,
          value: removePrefixConnectorIndex(name),
        })) ?? []);

  const hasMatchingOptions =
    data?.indexNames.some((name) =>
      name
        .toLocaleLowerCase()
        .includes(prefixConnectorIndex(query?.searchValue?.toLocaleLowerCase() || ''))
    ) ?? false;

  const isFullMatch =
    data?.indexNames.some(
      (name) =>
        name.toLocaleLowerCase() ===
        prefixConnectorIndex(query?.searchValue?.toLocaleLowerCase() || '')
    ) ?? false;

  const shouldPrependUserInputAsOption =
    !!query &&
    !!query.searchValue &&
    query.searchValue !== MANAGED_CONNECTOR_INDEX_PREFIX &&
    hasMatchingOptions &&
    !isFullMatch;

  const groupedOptions: Array<EuiComboBoxOptionOption<string>> = shouldPrependUserInputAsOption
    ? [
        {
          label: CREATE_NEW_INDEX_GROUP_LABEL,
          options: [
            {
              label: prefixConnectorIndex(query!.searchValue),
              value: query!.searchValue,
            },
          ],
        },
        { label: SELECT_EXISTING_INDEX_GROUP_LABEL, options },
      ]
    : [{ label: SELECT_EXISTING_INDEX_GROUP_LABEL, options }];

  useEffect(() => {
    setConnector(connector);
    makeRequest({ http });
    if (!connector.index_name && connector.name && sanitizedName) {
      checkIndexExists({ indexName: sanitizedName });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connector.id]);

  useEffect(() => {
    makeRequest({ searchQuery: query?.searchValue || undefined, http });
    if (query?.searchValue) {
      checkIndexExists({ indexName: query.searchValue });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  useEffect(() => {
    // Suggested name for managed connector should include the content- prefix
    setSanitizedName(prefixConnectorIndex(sanitizedNameWithoutPrefix));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connector.name]);

  const { hash } = useLocation();
  useEffect(() => {
    if (hash) {
      const id = hash.replace('#', '');
      if (id === 'attachIndexBox') {
        const element = document.getElementById(id);
        if (element) {
          element.scrollIntoView({ behavior: 'smooth' });
        }
      }
    }
  }, [hash]);

  const error =
    !!query && indexExists[query.searchValue]
      ? i18n.translate(
          'xpack.contentConnectors.attachIndexBox.euiFormRow.associatedIndexErrorTextLabel',
          {
            defaultMessage:
              "You can't create a new index using an existing index name. Choose an existing index or create a new index with a new name.",
          }
        )
      : attachApiError?.body?.message || createApiError?.body?.message || undefined;

  if (indexName) {
    // Do not render when on the index route
    return null;
  }

  return (
    <EuiPanel hasShadow={false} hasBorder id="attachIndexBox">
      <EuiTitle size="s">
        <h4>
          {i18n.translate('xpack.contentConnectors.attachIndexBox.h4.attachAnIndexLabel', {
            defaultMessage: 'Attach an index',
          })}
        </h4>
      </EuiTitle>
      <EuiSpacer />
      <EuiText size="s">
        <FormattedMessage
          id="xpack.contentConnectors.attachIndexBox.thisIndexWillHoldTextLabel"
          defaultMessage="This index will hold your data source content, and is optimized with default field mappings
          for relevant search experiences. Give your index a unique name and optionally set a default
          language analyzer for the index."
        />
      </EuiText>
      <EuiSpacer />
      <EuiFlexGroup>
        <EuiFlexItem>
          <EuiFormRow
            label={i18n.translate(
              'xpack.contentConnectors.attachIndexBox.euiFormRow.associatedIndexLabel',
              { defaultMessage: 'Associated index' }
            )}
            helpText={
              connector.is_native
                ? i18n.translate(
                    'xpack.contentConnectors.attachIndexBox.euiFormRow.associatedManagedConnectorIndexHelpTextLabel',
                    {
                      defaultMessage:
                        'Indices for managed content crawlers must be prefixed. Use an existing index or create a new one.',
                    }
                  )
                : i18n.translate(
                    'xpack.contentConnectors.attachIndexBox.euiFormRow.associatedIndexHelpTextLabel',
                    { defaultMessage: 'You can use an existing index or create a new one.' }
                  )
            }
            error={error}
            isInvalid={!!error}
          >
            <EuiComboBox
              isInvalid={!!error}
              placeholder={i18n.translate(
                'xpack.contentConnectors.attachIndexBox.euiFormRow.indexSelector.placeholder',
                { defaultMessage: 'Select or create an index' }
              )}
              customOptionText={i18n.translate(
                'xpack.contentConnectors.attachIndexBox.euiFormRow.indexSelector.customOption',
                {
                  defaultMessage: 'Create index {searchValue}',
                  values: { searchValue: prefixConnectorIndex('{searchValue}') },
                }
              )}
              isLoading={isLoading}
              options={groupedOptions}
              singleSelection={{ asPlainText: connector.is_native }}
              prepend={connector.is_native ? MANAGED_CONNECTOR_INDEX_PREFIX : undefined}
              onKeyDown={(event) => {
                // Index name should not contain spaces
                if (event.key === ' ') {
                  event.preventDefault();
                }
              }}
              onSearchChange={(searchValue) => {
                // Match by option value to ensure accurate comparison with non-prefixed
                // user input for managed connectors
                setQuery({
                  isFullMatch: options.some(
                    (option) => option.value === prefixConnectorIndex(searchValue)
                  ),
                  searchValue: prefixConnectorIndex(searchValue),
                });
              }}
              onChange={(selection) => {
                const currentSelection = selection[0];
                const selectedIndexOption = currentSelection
                  ? {
                      label: removePrefixConnectorIndex(currentSelection.label),
                      shouldCreate:
                        shouldPrependUserInputAsOption &&
                        currentSelection.value === query?.searchValue,
                    }
                  : undefined;
                setSelectedIndex(selectedIndexOption);
              }}
              selectedOptions={selectedIndex ? [selectedIndex] : undefined}
              onCreateOption={(value) => {
                setSelectedIndex({
                  label: removePrefixConnectorIndex(value.trim()),
                  shouldCreate: true,
                });
              }}
            />
          </EuiFormRow>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer />
      <EuiFlexGroup>
        <EuiFlexItem grow={false}>
          <EuiButton
            data-test-subj="entSearchContent-connector-connectorDetail-saveConfigurationButton"
            data-telemetry-id="entSearchContent-connector-connectorDetail-saveConfigurationButton"
            onClick={onSave}
            disabled={
              !selectedIndex ||
              prefixConnectorIndex(selectedIndex.label) === connector.index_name ||
              !!error
            }
            isLoading={isSaveLoading}
          >
            {i18n.translate('xpack.contentConnectors.attachIndexBox.saveConfigurationButtonLabel', {
              defaultMessage: 'Save configuration',
            })}
          </EuiButton>
        </EuiFlexItem>
      </EuiFlexGroup>

      {!connector.index_name && (
        <>
          <EuiSpacer size="m" />
          <EuiFlexGroup responsive={false} justifyContent="center" alignItems="center">
            <EuiFlexItem>
              <EuiHorizontalRule size="full" />
            </EuiFlexItem>
            <EuiText>
              <p>
                {i18n.translate('xpack.contentConnectors.attachIndexBox.orPanelLabel', {
                  defaultMessage: 'OR',
                })}
              </p>
            </EuiText>
            <EuiFlexItem>
              <EuiHorizontalRule size="full" />
            </EuiFlexItem>
          </EuiFlexGroup>
          <EuiSpacer size="m" />
          <EuiFlexGroup justifyContent="center">
            <EuiFlexItem grow={false}>
              <AiButton
                data-telemetry-id="entSearchContent-connector-connectorDetail-createAttachIndexButton"
                data-test-subj="entSearchContent-connector-connectorDetail-createAttachIndexButton"
                variant="accent"
                iconType="sparkles"
                onClick={() => {
                  createIndex({ indexName: sanitizedName, language: null, http });
                  setSelectedIndex({ label: sanitizedNameWithoutPrefix });
                }}
                isLoading={isSaveLoading || isExistLoading}
                isDisabled={indexExists[sanitizedName]}
              >
                {i18n.translate(
                  'xpack.contentConnectors.attachIndexBox.createSameIndexButtonLabel',
                  {
                    defaultMessage: 'Create and attach an index named {indexName}',
                    values: { indexName: sanitizedName },
                  }
                )}
              </AiButton>
              {indexExists[sanitizedName] && (
                <EuiText size="xs">
                  {i18n.translate('xpack.contentConnectors.attachIndexBox.indexNameExistsError', {
                    defaultMessage: 'Index with name {indexName} already exists',
                    values: { indexName: sanitizedName },
                  })}
                </EuiText>
              )}
            </EuiFlexItem>
          </EuiFlexGroup>
        </>
      )}
    </EuiPanel>
  );
};
