/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FC } from 'react';
import React, { useCallback, useRef, useState } from 'react';
import { EuiFlyout, EuiLoadingSpinner, EuiOverlayMask } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { Provider } from 'react-redux';
import type { Middleware } from '@reduxjs/toolkit';
import { css } from '@emotion/react';
import type { CoreStart } from '@kbn/core/public';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { KibanaRenderContextProvider } from '@kbn/react-kibana-context-render';
import { isEqual } from 'lodash';
import { RootDragDropProvider } from '@kbn/dom-drag-drop';
import { apiPublishesResolvedTimeRange } from '@kbn/presentation-publishing';
import type {
  TypedLensSerializedState,
  LensState,
  DatasourceMap,
  VisualizationMap,
  LensAppServices,
  LensStoreDeps,
  LensDocument,
  LensSerializedState,
  LensByRefSerializedState,
  LensByValueSerializedState,
  LensDatasourceId,
  DatasourceStates,
} from '@kbn/lens-common';
import type { LensPluginStartDependencies } from '../../../plugin';
import { getActiveDatasourceIdFromDoc } from '../../../utils';
import type { LensRootStore } from '../../../state_management';
import { saveUserChartTypeToSessionStorage } from '../../../chart_type_session_storage';
import {
  makeConfigureStore,
  loadInitial,
  initExisting,
  initEmpty,
  setSelectedLayerId,
  selectAdHocDataViews,
} from '../../../state_management';
import { generateId } from '../../../id_generator';
import { LensEditConfigurationFlyout } from './lens_configuration_flyout';
import type { EditConfigPanelProps, LensPanelStateUpdater } from './types';
import { LensDocumentService } from '../../../persistence';
import { EditorFrameServiceProvider } from '../../../editor_frame_service/editor_frame_service_context';
import { ESQLEditorContext } from '../../../editor_frame_service/editor_frame/config_panel/esql_editor_context';

export type EditLensConfigurationProps = Omit<
  EditConfigPanelProps,
  | 'startDependencies'
  | 'coreStart'
  | 'visualizationMap'
  | 'datasourceMap'
  | 'saveByRef'
  | 'setCurrentAttributes'
  | 'previousAttributes'
>;
function LoadingSpinnerWithOverlay() {
  return (
    <EuiOverlayMask>
      <EuiLoadingSpinner />
    </EuiOverlayMask>
  );
}

const getDatasourceStateValues = (datasourceStates: DatasourceStates) =>
  Object.fromEntries(
    Object.entries(datasourceStates).map(([datasourceId, { state }]) => [datasourceId, state])
  );

// exported for testing
export const updatingMiddleware =
  (updater: LensPanelStateUpdater): Middleware<{}, LensState> =>
  (store) =>
  (next) =>
  (action) => {
    const {
      datasourceStates: prevDatasourceStates,
      visualization: prevVisualization,
      activeDatasourceId: prevActiveDatasourceId,
    } = store.getState().lens;
    next(action);
    const { datasourceStates, visualization, activeDatasourceId } = store.getState().lens;
    // Mixed panels can update a datasource that is not the chart's active datasource. For
    // example, an ES|QL chart keeps static reference-line values in formBased state while
    // textBased remains active. Compare every datasource state so those edits update the panel,
    // but ignore loading metadata because it does not affect the rendered visualization.
    const previousDatasourceStateValues = getDatasourceStateValues(prevDatasourceStates);
    const datasourceStateValues = getDatasourceStateValues(datasourceStates);
    if (
      prevActiveDatasourceId !== activeDatasourceId ||
      !isEqual(previousDatasourceStateValues, datasourceStateValues) ||
      !isEqual(prevVisualization, visualization)
    ) {
      // ignore the actions that initialize the store with the state from the attributes
      // selectedLayerId is UI runtime state only and shouldn't trigger the updater
      if (
        initExisting.match(action) ||
        initEmpty.match(action) ||
        setSelectedLayerId.match(action) ||
        !visualization.activeId ||
        !activeDatasourceId
      ) {
        return;
      }
      // The user is updating the Visualization parameters,
      // this means he is choosing this chart
      saveUserChartTypeToSessionStorage(visualization.activeId);

      updater(
        datasourceStates[activeDatasourceId].state,
        visualization.state,
        visualization.activeId,
        // pass the store's active datasource id explicitly: during a datasource
        // conversion (e.g. formBased -> textBased) the serialized attributes can
        // lag behind the store, so re-deriving the id from them may pick a stale key
        (activeDatasourceId as LensDatasourceId | null) ?? undefined,
        datasourceStates,
        // ad hoc data views created during the editing session (e.g. for a new
        // reference line layer) are not part of the persisted attributes yet
        selectAdHocDataViews(store.getState())
      );
    }
  };

const MaybeWrapper = ({
  wrapInFlyout,
  closeFlyout,
  children,
}: {
  wrapInFlyout?: boolean;
  children: JSX.Element;
  closeFlyout?: () => void;
}) => {
  if (!wrapInFlyout) {
    return children;
  }
  return (
    <EuiFlyout
      data-test-subj="lnsEditOnFlyFlyout"
      type="push"
      ownFocus
      paddingSize="m"
      onClose={() => {
        closeFlyout?.();
      }}
      aria-label={i18n.translate('xpack.lens.config.editLabel', {
        defaultMessage: 'Edit configuration',
      })}
      role="dialog"
      size="s"
      hideCloseButton
      css={css`
        clip-path: none; // need to override the eui-flyout clip-path for dnd outside of the flyout
      `}
    >
      {children}
    </EuiFlyout>
  );
};

const EditLensConfiguration: FC<
  EditLensConfigurationProps & {
    coreStart: CoreStart;
    startDependencies: LensPluginStartDependencies;
    visualizationMap: VisualizationMap;
    datasourceMap: DatasourceMap;
    lensServices: LensAppServices;
  }
> = ({
  coreStart,
  startDependencies,
  visualizationMap,
  datasourceMap,
  lensServices,
  attributes,
  updatePanelState,
  updateSuggestion,
  closeFlyout,
  wrapInFlyout,
  panelId,
  savedObjectId,
  dataLoading$,
  lensAdapters,
  updateByRefInput,
  navigateToLensEditor,
  displayFlyoutHeader,
  isNewPanel,
  hidesSuggestions,
  onApply,
  onCancel,
  isReadOnly,
  parentApi,
  applyButtonLabel,
  hideTextBasedEditor,
}) => {
  const [currentAttributes, setCurrentAttributes] =
    useState<TypedLensSerializedState['attributes']>(attributes);

  const editorHeightRef = useRef<number | undefined>(undefined);

  /**
   * During inline editing of a by reference panel, the panel is converted to a by value one.
   * When the user applies the changes we save them to the Lens SO
   */
  const saveByRef = useCallback(
    async (attrs: LensDocument) => {
      const lensDocumentService = new LensDocumentService(lensServices.http);
      await lensDocumentService.save({
        ...attrs,
        savedObjectId,
      });
    },
    [lensServices.http, savedObjectId]
  );

  // Derive datasourceId from currentAttributes so it updates when attributes change
  // (e.g., after converting from formBased to textBased)
  const currentDatasourceId = getActiveDatasourceIdFromDoc(currentAttributes);

  if (currentDatasourceId === null) {
    return <LoadingSpinnerWithOverlay />;
  }

  const datasourceState = currentAttributes.state.datasourceStates[currentDatasourceId];

  const storeDeps: LensStoreDeps = {
    lensServices,
    datasourceMap,
    visualizationMap,
    initialContext:
      datasourceState && 'initialContext' in datasourceState
        ? datasourceState.initialContext
        : undefined,
    visualizationType: attributes.visualizationType,
    // A parent that publishes a resolved range pins the session and its reference time. Starting a
    // new session here would move "now" for every panel and break replayed dashboards.
    isSearchSessionManagedByHost: () =>
      apiPublishesResolvedTimeRange(parentApi) &&
      parentApi.resolvedTimeRange$.getValue() !== undefined,
  };
  const lensStore: LensRootStore = makeConfigureStore(
    storeDeps,
    undefined,
    updatingMiddleware(updatePanelState)
  );

  let initialInput: LensSerializedState;
  const id = panelId ?? generateId();
  if (savedObjectId) {
    initialInput = {
      id,
      ref_id: savedObjectId,
      // @ts-ignore: intentionally include attributes here to avoid triggering loadFromLibrary
      attributes: currentAttributes,
    } satisfies LensByRefSerializedState;
  } else {
    initialInput = {
      id,
      attributes: currentAttributes,
    } satisfies LensByValueSerializedState;
  }

  lensStore.dispatch(
    loadInitial({
      initialInput,
      inlineEditing: true,
      hideTextBasedEditor,
    })
  );

  const configPanelProps: EditConfigPanelProps = {
    attributes: currentAttributes,
    updatePanelState,
    updateSuggestion,
    closeFlyout,
    coreStart,
    startDependencies,
    dataLoading$,
    lensAdapters,
    saveByRef,
    savedObjectId,
    updateByRefInput,
    navigateToLensEditor: currentDatasourceId === 'textBased' ? undefined : navigateToLensEditor,
    displayFlyoutHeader,
    hidesSuggestions,
    setCurrentAttributes,
    isNewPanel,
    onApply,
    onCancel,
    isReadOnly,
    parentApi,
    panelId,
    applyButtonLabel,
    hideTextBasedEditor,
  };

  return (
    <MaybeWrapper wrapInFlyout={wrapInFlyout} closeFlyout={closeFlyout}>
      <ESQLEditorContext.Provider value={{ editorHeightRef }}>
        <Provider store={lensStore}>
          <KibanaRenderContextProvider {...coreStart}>
            <KibanaContextProvider services={lensServices}>
              <EditorFrameServiceProvider
                datasourceMap={datasourceMap}
                visualizationMap={visualizationMap}
              >
                <RootDragDropProvider>
                  {coreStart.rendering.addContext(
                    <LensEditConfigurationFlyout {...configPanelProps} />
                  )}
                </RootDragDropProvider>
              </EditorFrameServiceProvider>
            </KibanaContextProvider>
          </KibanaRenderContextProvider>
        </Provider>
      </ESQLEditorContext.Provider>
    </MaybeWrapper>
  );
};

export async function getEditLensConfiguration(
  coreStart: CoreStart,
  startDependencies: LensPluginStartDependencies,
  visualizationMap?: VisualizationMap,
  datasourceMap?: DatasourceMap
) {
  const { getLensServices, getLensAttributeService } = await import('../../../async_services');
  const lensServices = await getLensServices(
    coreStart,
    startDependencies,
    getLensAttributeService(coreStart.http)
  );

  return (props: EditLensConfigurationProps) => {
    if (!lensServices || !datasourceMap || !visualizationMap) {
      return <LoadingSpinnerWithOverlay />;
    }

    return (
      <EditLensConfiguration
        coreStart={coreStart}
        startDependencies={startDependencies}
        visualizationMap={visualizationMap}
        datasourceMap={datasourceMap}
        lensServices={lensServices}
        {...props}
      />
    );
  };
}
