/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';

import type { ActionConnectorTableItem } from '@kbn/triggers-actions-ui-plugin/public/types';
import { CasesConnectorFeatureId } from '@kbn/actions-plugin/common';
import type {
  ActionConnector,
  ObservableTypeSettingConfiguration,
} from '../../../common/types/domain';
import { getNoneConnector } from '../../../common/utils/connectors';
import { useKibana } from '../../common/lib/kibana';
import { useGetActionTypes } from '../../containers/configure/use_action_types';
import { useGetCaseConfiguration } from '../../containers/configure/use_get_case_configuration';
import { useGetSupportedActionConnectors } from '../../containers/configure/use_get_supported_action_connectors';
import { usePersistConfiguration } from '../../containers/configure/use_persist_configuration';
import type { ClosureType } from '../../containers/configure/types';
import { normalizeActionConnector, normalizeCaseConnector } from './utils';
import { getConnectorById } from '../utils';
import { useCasesContext } from '../cases_context/use_cases_context';
import { useLicense } from '../../common/use_license';
import { useCasesFeatures } from '../../common/use_cases_features';
import { CommonFlyout } from './flyout';
import { ObservableTypesForm } from '../observable_types/form';
import {
  toObservableTypeRows,
  toObservableTypes,
  toObservableTypeSettings,
  withObservableTypeFormValue,
} from '../observable_types/observable_type_rows';
import type {
  ObservableTypeFormValue,
  ObservableTypeRow,
} from '../observable_types/observable_type_rows';
import * as i18n from './translations';

export interface ConfigureCasesFlyout<ExtraFlyoutType extends string = never> {
  type: 'addConnector' | 'editConnector' | 'observableTypes' | ExtraFlyoutType;
  visible: boolean;
}

const NO_OBSERVABLE_TYPE_SETTINGS: readonly ObservableTypeSettingConfiguration[] = [];

/**
 * Shared state and handlers for the connector, closure-type, and observable-types
 * sections of the case settings page. Callers that need additional flyout types of
 * their own (e.g. the legacy page's custom fields and templates flyouts) can pass those
 * as the `ExtraFlyoutType` generic so `setFlyOutVisibility` stays the single source of
 * truth for "which flyout is open".
 */
export const useConfigureCasesController = <ExtraFlyoutType extends string = never>() => {
  const { permissions } = useCasesContext();
  const { triggersActionsUi } = useKibana().services;
  const license = useLicense();
  const hasMinimumLicensePermissions = license.isAtLeastGold();
  const hasMinimumLicensePermissionsForObservables = license.isAtLeastPlatinum();
  const { isObservablesFeatureEnabled, isExtractObservablesEnabled } = useCasesFeatures();

  const [connectorIsValid, setConnectorIsValid] = useState(true);
  const [flyOutVisibility, setFlyOutVisibility] =
    useState<ConfigureCasesFlyout<ExtraFlyoutType> | null>(null);
  const [editedConnectorItem, setEditedConnectorItem] = useState<ActionConnectorTableItem | null>(
    null
  );
  const [observableTypeToEdit, setObservableTypeToEdit] = useState<ObservableTypeFormValue | null>(
    null
  );

  const {
    data: currentConfiguration,
    isLoading: loadingCaseConfigure,
    isFetching: isFetchingCaseConfigure,
    isFetched: isFetchedCaseConfigure,
    isError: isErrorCaseConfigure,
    refetch: refetchCaseConfigure,
  } = useGetCaseConfiguration();

  const {
    id: configurationId,
    version: configurationVersion,
    closureType,
    connector,
    mappings,
    customFields,
    templates,
    observableTypes,
    observableTypeSettings = NO_OBSERVABLE_TYPE_SETTINGS,
    extractObservables,
    workflowTags,
  } = currentConfiguration;

  const {
    mutate: persistCaseConfigure,
    mutateAsync: persistCaseConfigureAsync,
    isLoading: isPersistingConfiguration,
  } = usePersistConfiguration();

  const isLoadingCaseConfiguration = loadingCaseConfigure || isPersistingConfiguration;

  const {
    isLoading: isLoadingConnectors,
    data: connectors = [],
    refetch: refetchConnectors,
  } = useGetSupportedActionConnectors();

  const {
    isLoading: isLoadingActionTypes,
    data: actionTypes = [],
    refetch: refetchActionTypes,
  } = useGetActionTypes();

  const onConnectorUpdated = useCallback(
    async (updatedConnector: ActionConnector) => {
      setEditedConnectorItem(updatedConnector as ActionConnectorTableItem);
      refetchConnectors();
      refetchActionTypes();
      refetchCaseConfigure();
    },
    [refetchActionTypes, refetchCaseConfigure, refetchConnectors]
  );

  const onConnectorCreated = useCallback(
    async (createdConnector: ActionConnector) => {
      const caseConnector = normalizeActionConnector(createdConnector);

      await persistCaseConfigureAsync({
        connector: caseConnector,
        closureType,
        customFields,
        templates,
        observableTypes,
        workflowTags,
        id: configurationId,
        version: configurationVersion,
      });

      onConnectorUpdated(createdConnector);
    },
    [
      persistCaseConfigureAsync,
      closureType,
      customFields,
      templates,
      observableTypes,
      workflowTags,
      configurationId,
      configurationVersion,
      onConnectorUpdated,
    ]
  );

  const isLoadingAny =
    isLoadingConnectors ||
    isPersistingConfiguration ||
    loadingCaseConfigure ||
    isLoadingActionTypes;
  const updateConnectorDisabled = isLoadingAny || !connectorIsValid || connector.id === 'none';

  const onClickUpdateConnector = useCallback(() => {
    setFlyOutVisibility({ type: 'editConnector', visible: true });
  }, []);

  const onCloseAddFlyout = useCallback(() => {
    setFlyOutVisibility({ type: 'addConnector', visible: false });
  }, []);

  const onCloseEditFlyout = useCallback(() => {
    setFlyOutVisibility({ type: 'editConnector', visible: false });
  }, []);

  const onAddNewConnector = useCallback(() => {
    setFlyOutVisibility({ type: 'addConnector', visible: true });
  }, []);

  const onChangeConnector = useCallback(
    (id: string) => {
      if (id === 'add-connector') {
        setFlyOutVisibility({ type: 'addConnector', visible: true });
        return;
      }

      const actionConnector = getConnectorById(id, connectors);
      const caseConnector =
        actionConnector != null ? normalizeActionConnector(actionConnector) : getNoneConnector();

      persistCaseConfigure({
        connector: caseConnector,
        closureType,
        customFields,
        templates,
        observableTypes,
        workflowTags,
        id: configurationId,
        version: configurationVersion,
      });
    },
    [
      connectors,
      persistCaseConfigure,
      closureType,
      customFields,
      templates,
      observableTypes,
      workflowTags,
      configurationId,
      configurationVersion,
    ]
  );

  const onChangeClosureType = useCallback(
    (type: ClosureType) => {
      persistCaseConfigure({
        connector,
        customFields,
        templates,
        observableTypes,
        workflowTags,
        id: configurationId,
        version: configurationVersion,
        closureType: type,
      });
    },
    [
      configurationId,
      configurationVersion,
      connector,
      customFields,
      templates,
      observableTypes,
      workflowTags,
      persistCaseConfigure,
    ]
  );

  const onChangeExtractObservables = useCallback(
    (value: boolean) => {
      persistCaseConfigure({
        connector,
        customFields,
        templates,
        observableTypes,
        workflowTags,
        id: configurationId,
        version: configurationVersion,
        closureType,
        extractObservables: value,
      });
    },
    [
      configurationId,
      configurationVersion,
      closureType,
      connector,
      customFields,
      templates,
      observableTypes,
      workflowTags,
      persistCaseConfigure,
    ]
  );

  useEffect(() => {
    if (
      !isLoadingConnectors &&
      connector.id !== 'none' &&
      !connectors.some((c) => c.id === connector.id)
    ) {
      setConnectorIsValid(false);
    } else if (
      !isLoadingConnectors &&
      (connector.id === 'none' || connectors.some((c) => c.id === connector.id))
    ) {
      setConnectorIsValid(true);
    }
  }, [connectors, connector, isLoadingConnectors]);

  useEffect(() => {
    if (!isLoadingConnectors && connector.id !== 'none') {
      setEditedConnectorItem(
        normalizeCaseConnector(connectors, connector) as ActionConnectorTableItem
      );
    }
  }, [connectors, connector, isLoadingConnectors]);

  const ConnectorAddFlyout = useMemo(
    () =>
      flyOutVisibility?.type === 'addConnector' && flyOutVisibility?.visible
        ? triggersActionsUi.getAddConnectorFlyout({
            onClose: onCloseAddFlyout,
            featureId: CasesConnectorFeatureId,
            onConnectorCreated,
          })
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [flyOutVisibility]
  );

  const ConnectorEditFlyout = useMemo(
    () =>
      editedConnectorItem && flyOutVisibility?.type === 'editConnector' && flyOutVisibility?.visible
        ? triggersActionsUi.getEditConnectorFlyout({
            connector: editedConnectorItem,
            onClose: onCloseEditFlyout,
            onConnectorUpdated,
          })
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [connector.id, editedConnectorItem, flyOutVisibility]
  );

  const onEditObservableType = useCallback(
    (key: string) => {
      const selectedObservableType = observableTypes.find((item) => item.key === key);

      if (selectedObservableType) {
        const valuePattern = observableTypeSettings.find((item) => item.key === key)?.valuePattern;
        const paths = toObservableTypeRows({ observableTypes, observableTypeSettings }).find(
          (row) => row.key === key
        )?.paths;
        setObservableTypeToEdit({
          ...selectedObservableType,
          ...(valuePattern !== undefined && { valuePattern }),
          ...(paths !== undefined && { paths }),
        });
      }
      setFlyOutVisibility({ type: 'observableTypes', visible: true });
    },
    [observableTypes, observableTypeSettings]
  );

  const onDeleteObservableType = useCallback(
    (key: string) => {
      const remainingObservableTypes = observableTypes.filter((field) => field.key !== key);

      persistCaseConfigure({
        connector,
        observableTypes: remainingObservableTypes,
        workflowTags,
        id: configurationId,
        version: configurationVersion,
        closureType,
        customFields,
        templates,
      });
    },
    [
      closureType,
      configurationId,
      configurationVersion,
      connector,
      observableTypes,
      workflowTags,
      persistCaseConfigure,
      customFields,
      templates,
    ]
  );

  const onCloseObservableTypesFlyout = useCallback(() => {
    setFlyOutVisibility({ type: 'observableTypes', visible: false });
    setObservableTypeToEdit(null);
  }, []);

  const onObservableTypeSave = useCallback(
    (data: ObservableTypeFormValue) => {
      const rows = withObservableTypeFormValue(
        toObservableTypeRows({ observableTypes, observableTypeSettings }),
        data
      );

      persistCaseConfigure({
        connector,
        id: configurationId,
        version: configurationVersion,
        closureType,
        observableTypes: toObservableTypes(rows),
        ...(isExtractObservablesEnabled && {
          observableTypeSettings: toObservableTypeSettings(rows),
        }),
        workflowTags,
        customFields,
        templates,
      });

      onCloseObservableTypesFlyout();
    },
    [
      isExtractObservablesEnabled,
      observableTypes,
      observableTypeSettings,
      persistCaseConfigure,
      connector,
      configurationId,
      configurationVersion,
      closureType,
      customFields,
      templates,
      workflowTags,
      onCloseObservableTypesFlyout,
    ]
  );

  const onSaveObservableTypeRows = useCallback(
    (rows: readonly ObservableTypeRow[]) => {
      persistCaseConfigure({
        connector,
        closureType,
        customFields,
        templates,
        observableTypes: toObservableTypes(rows),
        ...(isExtractObservablesEnabled && {
          observableTypeSettings: toObservableTypeSettings(rows),
        }),
        workflowTags,
        id: configurationId,
        version: configurationVersion,
      });
    },
    [
      isExtractObservablesEnabled,
      connector,
      closureType,
      customFields,
      templates,
      workflowTags,
      configurationId,
      configurationVersion,
      persistCaseConfigure,
    ]
  );

  const onChangeWorkflowTags = useCallback(
    (updatedWorkflowTags: string[]) => {
      persistCaseConfigure({
        connector,
        closureType,
        customFields,
        templates,
        observableTypes,
        workflowTags: updatedWorkflowTags,
        id: configurationId,
        version: configurationVersion,
      });
    },
    [
      connector,
      closureType,
      customFields,
      templates,
      observableTypes,
      persistCaseConfigure,
      configurationId,
      configurationVersion,
    ]
  );

  const AddOrEditObservableTypeFlyout =
    flyOutVisibility?.type === 'observableTypes' && flyOutVisibility?.visible ? (
      <CommonFlyout<ObservableTypeFormValue>
        isLoading={isLoadingCaseConfiguration}
        disabled={!permissions.settings || isLoadingCaseConfiguration}
        onCloseFlyout={onCloseObservableTypesFlyout}
        onSaveField={onObservableTypeSave}
        renderHeader={() => (
          <span>{observableTypeToEdit ? i18n.EDIT_OBSERVABLE_TYPE : i18n.ADD_OBSERVABLE_TYPE}</span>
        )}
      >
        {({ onChange }) => (
          <ObservableTypesForm
            onChange={onChange}
            initialValue={observableTypeToEdit}
            showValuePattern={isExtractObservablesEnabled}
          />
        )}
      </CommonFlyout>
    ) : null;

  return {
    hasMinimumLicensePermissions,
    hasMinimumLicensePermissionsForObservables,
    isObservablesFeatureEnabled,
    isExtractObservablesEnabled,
    configurationId,
    configurationVersion,
    closureType,
    connector,
    mappings,
    customFields,
    templates,
    observableTypes,
    observableTypeSettings,
    extractObservables,
    workflowTags,
    isPersistingConfiguration,
    isLoadingCaseConfiguration,
    isFetchingCaseConfiguration: isFetchingCaseConfigure,
    isCaseConfigurationFetched: isFetchedCaseConfigure,
    isConfigurationFetchError: isErrorCaseConfigure,
    isLoadingConnectors,
    connectors,
    actionTypes,
    isLoadingAny,
    connectorIsValid,
    updateConnectorDisabled,
    flyOutVisibility,
    setFlyOutVisibility,
    persistCaseConfigure,
    onClickUpdateConnector,
    onAddNewConnector,
    onChangeConnector,
    onChangeClosureType,
    onChangeExtractObservables,
    ConnectorAddFlyout,
    ConnectorEditFlyout,
    onEditObservableType,
    onDeleteObservableType,
    onSaveObservableTypeRows,
    onChangeWorkflowTags,
    AddOrEditObservableTypeFlyout,
  };
};

export type UseConfigureCasesController = ReturnType<typeof useConfigureCasesController>;
