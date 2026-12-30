/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useCallback, useEffect, useRef, useState } from 'react';
import { isEqual } from 'lodash';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import {
  EuiTitle,
  EuiAccordion,
  useEuiTheme,
  EuiFlexGroup,
  EuiFlexItem,
  euiScrollBarStyles,
  EuiWindowEvent,
  keys,
  EuiButtonIcon,
  EuiToolTip,
} from '@elastic/eui';
import type {
  DatasourceStates,
  EsqlConversionFailureReason,
  TypedLensSerializedState,
  LensDatasourceId,
} from '@kbn/lens-common';
import { LENS_DATASOURCE_ID, LENS_LAYER_TYPES, isTextBasedAttributes } from '@kbn/lens-common';
import { buildExpression } from '../../../editor_frame_service/editor_frame/expression_helpers';
import type { TextBasedQueryState } from '../../../editor_frame_service/editor_frame/config_panel/types';
import { getLensFeatureFlags } from '../../../get_feature_flags';
import {
  useLensSelector,
  selectFramePublicAPI,
  useLensDispatch,
  selectHideTextBasedEditor,
  selectSelectedLayerId,
} from '../../../state_management';
import { serializeVisualizationToSave } from '../../../state_management/shared_logic';
import {
  EXPRESSION_BUILD_ERROR_ID,
  getAbsoluteDateRange,
  getActiveDatasourceIdFromDoc,
} from '../../../utils';
import { LayerConfiguration } from './layer_configuration_section';
import type { EditConfigPanelProps } from './types';
import { FlyoutWrapper } from './flyout_wrapper';
import { SuggestionPanel } from '../../../editor_frame_service/editor_frame/suggestion_panel';
import { useHasMultipleVisibleLayers } from '../../../editor_frame_service/editor_frame/config_panel/use_has_multiple_visible_layers';
import { VisualizationToolbarWrapper } from '../../../editor_frame_service/editor_frame/visualization_toolbar';
import { useEditorFrameService } from '../../../editor_frame_service/editor_frame_service_context';
import { useApplicationUserMessages } from '../../get_application_user_messages';
import {
  reportEsqlConversionEvent,
  trackCreateUiCounterEvents,
  trackSaveUiCounterEvents,
} from '../../../lens_ui_telemetry';
import type { LensEsqlConversionEventParams } from '../../../lens_ui_telemetry';
import { getInlineTelemetrySource } from '../../app_helpers';
import { getParentContext } from '../../../react_embeddable/helper';
import { useCurrentAttributes } from './use_current_attributes';
import { deleteUserChartTypeFromSessionStorage } from '../../../chart_type_session_storage';
import { LayerTabsWrapper } from './layer_tabs';
import { useAddLayerButton } from './use_add_layer_button';
import { ConvertToEsqlModal } from './convert_to_esql_modal';
import { useEsqlConversionCheck } from './use_esql_conversion_check';

export function LensEditConfigurationFlyout({
  attributes,
  coreStart,
  startDependencies,
  updatePanelState,
  updateSuggestion,
  setCurrentAttributes,
  closeFlyout,
  saveByRef,
  savedObjectId,
  updateByRefInput,
  dataLoading$,
  lensAdapters,
  navigateToLensEditor,
  displayFlyoutHeader,
  isNewPanel,
  hidesSuggestions,
  onApply: onApplyCallback,
  onCancel: onCancelCallback,
  isReadOnly,
  parentApi,
  panelId,
  applyButtonLabel,
}: EditConfigPanelProps) {
  const euiTheme = useEuiTheme();
  const previousAttributes = useRef<TypedLensSerializedState['attributes']>(attributes);
  // Set once the user converted the chart to ES|QL in this flyout session, used to report the
  // `saved` step of the conversion funnel
  const conversionTelemetryProps = useRef<Omit<LensEsqlConversionEventParams, 'event_name'>>();
  const reportedUnavailableReasons = useRef(new Set<string>());
  // Funnel state of this flyout session: `opened` -> clicked the convert button or `not_clicked`
  const conversionFunnelSession = useRef<{
    opened: boolean;
    clicked: boolean;
    closed: boolean;
    isAvailable: boolean;
    failureReason?: EsqlConversionFailureReason;
  }>({ opened: false, clicked: false, closed: false, isAvailable: false });

  const { datasourceMap, visualizationMap } = useEditorFrameService();

  // Derive datasourceId from attributes - this updates when converting between formBased and textBased
  const datasourceId = getActiveDatasourceIdFromDoc(attributes) as LensDatasourceId;

  const [isInlineFlyoutVisible, setIsInlineFlyoutVisible] = useState(true);
  const [isLayerAccordionOpen, setIsLayerAccordionOpen] = useState(true);
  const [isSuggestionsAccordionOpen, setIsSuggestionsAccordionOpen] = useState(false);
  const [isESQLResultsAccordionOpen, setIsESQLResultsAccordionOpen] = useState(false);
  const [esqlQueryState, setESQLQueryState] = useState<TextBasedQueryState | null>(null);

  const { datasourceStates, visualization, isLoading, annotationGroups, searchSessionId } =
    useLensSelector((state) => state.lens);
  const hideTextBasedEditor = useLensSelector(selectHideTextBasedEditor);
  const selectedLayerId = useLensSelector(selectSelectedLayerId);

  const activeVisualization =
    visualizationMap[visualization.activeId ?? attributes.visualizationType];

  const framePublicAPI = useLensSelector((state) => selectFramePublicAPI(state, datasourceMap));

  framePublicAPI.absDateRange = getAbsoluteDateRange(
    startDependencies.data.query.timefilter.timefilter
  );

  const dispatch = useLensDispatch();

  const currentAttributes: TypedLensSerializedState['attributes'] | undefined =
    useCurrentAttributes({
      initialAttributes: attributes,
    });

  const attributesChanged = useMemo<boolean>(() => {
    if (isNewPanel) return true;

    const previousAttrs = previousAttributes.current;
    const previousReferences = [
      ...previousAttrs.references,
      ...(previousAttrs.state.internalReferences ?? []),
    ];
    // Persisted secondary datasources (for example, a form-based reference line on
    // an ES|QL chart) must participate in dirty detection. Include the current active
    // datasource as well so datasource conversions are still detected.
    const datasourceIds = new Set<LensDatasourceId>([
      ...(Object.keys(previousAttrs.state.datasourceStates) as LensDatasourceId[]),
      datasourceId,
    ]);

    for (const id of datasourceIds) {
      const currentDatasourceState = datasourceStates[id]?.state;
      const previousDatasourceState = previousAttrs.state.datasourceStates[id];
      if (!currentDatasourceState || !previousDatasourceState) {
        return true;
      }

      const currentDatasource = datasourceMap[id as LensDatasourceId];
      const currentPersistable = currentDatasource.getPersistableState(currentDatasourceState);
      // Only textBased stores private state (e.g. indexPatternRefs) in attributes;
      // formBased attributes are already persistable and getPersistableState expects private state.
      const previousPersistable =
        id === LENS_DATASOURCE_ID.TEXT_BASED
          ? currentDatasource.getPersistableState(previousDatasourceState)
          : {
              state: previousDatasourceState,
              references: previousReferences,
            };

      if (
        !currentDatasource.isEqual(
          previousPersistable.state,
          previousPersistable.references,
          currentPersistable.state,
          currentPersistable.references
        )
      ) {
        return true;
      }
    }

    const visualizationState = visualization.state;
    const customIsEqual = visualizationMap[previousAttrs.visualizationType]?.isEqual;
    const visualizationStateIsEqual = customIsEqual
      ? (() => {
          try {
            return customIsEqual(
              previousAttrs.state.visualization,
              previousAttrs.references,
              visualizationState,
              attributes.references,
              annotationGroups
            );
          } catch (err) {
            return false;
          }
        })()
      : isEqual(visualizationState, previousAttrs.state.visualization);

    return !visualizationStateIsEqual;
  }, [
    datasourceStates,
    datasourceId,
    datasourceMap,
    attributes.references,
    visualization.state,
    isNewPanel,
    visualizationMap,
    annotationGroups,
  ]);

  // Reports that the flyout is closing without the convert button having been clicked
  const reportClosedWithoutConversionClick = useCallback(() => {
    const session = conversionFunnelSession.current;
    if (!session.opened || session.clicked || session.closed) return;
    session.closed = true;
    reportEsqlConversionEvent(coreStart.analytics, {
      event_name: 'not_clicked',
      visualization_type: visualization.activeId ?? undefined,
      is_new_panel: Boolean(isNewPanel),
      is_available: session.isAvailable,
      ...(session.isAvailable || !session.failureReason
        ? {}
        : { failure_reason: session.failureReason }),
    });
  }, [coreStart.analytics, visualization.activeId, isNewPanel]);

  // The flyout can also go away without Apply/Cancel: the page navigates, the host closes the
  // flyout or the tab is closed. Report those too, using the latest callback from a stable effect.
  const reportClosedRef = useRef(reportClosedWithoutConversionClick);
  reportClosedRef.current = reportClosedWithoutConversionClick;
  useEffect(() => {
    const onPageHide = () => reportClosedRef.current();
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      reportClosedRef.current();
    };
  }, []);

  const onCancel = useCallback(() => {
    reportClosedWithoutConversionClick();
    setIsInlineFlyoutVisible(false);
    const previousAttrs = previousAttributes.current;
    if (attributesChanged) {
      // Use the datasourceId from the previous attributes, not the current one
      // This is important when canceling after a datasource conversion (e.g., formBased -> textBased)
      const previousDatasourceId = getActiveDatasourceIdFromDoc(previousAttrs) as LensDatasourceId;
      if (previousAttrs.visualizationType === visualization.activeId) {
        const currentDatasourceState = datasourceMap[previousDatasourceId].injectReferencesToLayers
          ? datasourceMap[previousDatasourceId]?.injectReferencesToLayers?.(
              previousAttrs.state.datasourceStates[previousDatasourceId],
              previousAttrs.references
            )
          : previousAttrs.state.datasourceStates[previousDatasourceId];
        // restore every datasource state from the previous attributes, not only the
        // active one, so non-active loaded states are not dropped on cancel
        const allPreviousDatasourceStates: DatasourceStates = Object.fromEntries(
          Object.entries(previousAttrs.state.datasourceStates).map(([id, state]) => [
            id,
            {
              isLoading: false,
              state:
                datasourceMap[id as LensDatasourceId]?.injectReferencesToLayers?.(
                  state,
                  previousAttrs.references
                ) ?? state,
            },
          ])
        );
        updatePanelState?.(
          currentDatasourceState,
          previousAttrs.state.visualization,
          undefined,
          previousDatasourceId,
          allPreviousDatasourceStates
        );
      } else {
        updateSuggestion?.(previousAttrs);
      }
      if (savedObjectId) {
        updateByRefInput?.(savedObjectId, previousAttrs);
      }
    }
    // Remove the user's preferred chart type from localStorage
    deleteUserChartTypeFromSessionStorage();
    onCancelCallback?.();
    closeFlyout?.();
  }, [
    attributesChanged,
    closeFlyout,
    visualization.activeId,
    savedObjectId,
    datasourceMap,
    updatePanelState,
    updateSuggestion,
    updateByRefInput,
    onCancelCallback,
    reportClosedWithoutConversionClick,
  ]);

  const textBasedMode = isTextBasedAttributes(attributes);

  const onTextBasedQueryStateChange = useCallback((state: TextBasedQueryState) => {
    setESQLQueryState(state);
  }, []);

  const onApply = useCallback(async () => {
    if (visualization.activeId == null || !currentAttributes) {
      return;
    }

    let attributesToSave: TypedLensSerializedState['attributes'];
    try {
      // Run the apply callback first so auto-save operations (e.g. linked annotations)
      // complete before the visualization is persisted via saveByRef.
      const updatedAttributes = await onApplyCallback?.(currentAttributes);
      attributesToSave = updatedAttributes ?? currentAttributes;
    } catch (err) {
      coreStart.notifications.toasts.addError(err instanceof Error ? err : new Error(String(err)), {
        title: i18n.translate('xpack.lens.config.applyError', {
          defaultMessage: 'Failed to apply changes',
        }),
      });
      return;
    }

    if (savedObjectId) {
      const serializedAttrs = serializeVisualizationToSave(attributesToSave, activeVisualization);
      saveByRef?.(serializedAttrs);
      updateByRefInput?.(savedObjectId, attributesToSave);
    }

    // check if visualization type changed, if it did, don't pass the previous visualization state
    const prevVisState =
      previousAttributes.current.visualizationType === visualization.activeId
        ? previousAttributes.current.state.visualization
        : undefined;
    const telemetryEvents = activeVisualization.getTelemetryEventsOnSave?.(
      visualization.state,
      prevVisState
    );
    if (telemetryEvents && telemetryEvents.length) {
      trackSaveUiCounterEvents(telemetryEvents);
    }
    if (isNewPanel) {
      trackCreateUiCounterEvents(
        isTextBasedAttributes(attributesToSave) ? 'esql' : 'dsl',
        getInlineTelemetrySource(getParentContext(parentApi)?.type)
      );
    }

    // Final step of the conversion funnel: the chart converted in this flyout session got saved
    if (conversionTelemetryProps.current && isTextBasedAttributes(attributesToSave)) {
      reportEsqlConversionEvent(coreStart.analytics, {
        ...conversionTelemetryProps.current,
        event_name: 'saved',
      });
    }

    reportClosedWithoutConversionClick();

    deleteUserChartTypeFromSessionStorage();
    closeFlyout?.();
  }, [
    reportClosedWithoutConversionClick,
    visualization.activeId,
    savedObjectId,
    isNewPanel,
    closeFlyout,
    onApplyCallback,
    visualization.state,
    activeVisualization,
    currentAttributes,
    coreStart.notifications.toasts,
    coreStart.analytics,
    saveByRef,
    updateByRefInput,
    parentApi,
  ]);

  const { getUserMessages } = useApplicationUserMessages({
    coreStart,
    framePublicAPI,
    activeDatasourceId: datasourceId,
    datasourceState: datasourceStates[datasourceId],
    datasource: datasourceMap[datasourceId],
    dispatch,
    visualization: activeVisualization,
    visualizationType: visualization.activeId,
    visualizationState: visualization,
  });

  const editorContainer = useRef(null);

  const isSaveable = useMemo(() => {
    if (!attributesChanged) {
      return false;
    }
    if (!visualization.state || !visualization.activeId) {
      return false;
    }
    // For text-based mode, check if query has been successfully concluded (no runtime errors, and not pending)
    if (textBasedMode && esqlQueryState) {
      if (esqlQueryState.hasErrors || esqlQueryState.isQueryPendingSubmit) {
        return false;
      }
    }
    const visualizationErrors = getUserMessages(['visualization'], {
      severity: 'error',
    });
    // shouldn't build expression if there is any type of error other than an expression build error
    // (in which case we try again every time because the config might have changed)
    if (visualizationErrors.every((error) => error.uniqueId === EXPRESSION_BUILD_ERROR_ID)) {
      return Boolean(
        buildExpression({
          visualization: activeVisualization,
          visualizationState: visualization.state,
          datasourceMap,
          datasourceStates,
          datasourceLayers: framePublicAPI.datasourceLayers,
          indexPatterns: framePublicAPI.dataViews.indexPatterns,
          dateRange: framePublicAPI.dateRange,
          nowInstant: startDependencies.data.nowProvider.get(),
          searchSessionId,
        })
      );
    }
  }, [
    attributesChanged,
    activeVisualization,
    datasourceMap,
    datasourceStates,
    framePublicAPI.dataViews.indexPatterns,
    framePublicAPI.dateRange,
    framePublicAPI.datasourceLayers,
    searchSessionId,
    startDependencies.data.nowProvider,
    visualization.activeId,
    visualization.state,
    getUserMessages,
    textBasedMode,
    esqlQueryState,
  ]);

  // Tooltip message when Apply button is disabled due to an unrun ES|QL query
  const applyButtonDisabledTooltip = useMemo(() => {
    if (textBasedMode && esqlQueryState?.isQueryPendingSubmit) {
      return i18n.translate('xpack.lens.config.applyFlyoutRunQueryTooltip', {
        defaultMessage: 'Run the ES|QL query to apply changes',
      });
    }
    return undefined;
  }, [textBasedMode, esqlQueryState?.isQueryPendingSubmit]);

  const addLayerButton = useAddLayerButton(
    framePublicAPI,
    coreStart,
    startDependencies.dataViews,
    startDependencies.uiActions,
    setIsInlineFlyoutVisible
  );

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === keys.ESCAPE) {
      onCancel();
    }
  };

  const layerIds = useMemo(() => {
    return activeVisualization && visualization.state
      ? activeVisualization.getLayerIds(visualization.state)
      : [];
  }, [activeVisualization, visualization.state]);

  // Suggestions are single-layer: applying one would silently drop the other
  // layers (e.g. annotations, reference lines), so show the panel only for
  // single-layer ES|QL charts edited via layer tabs. Hidden layers (e.g. the
  // metric trendline) do not render as tabs and must not count here.
  const hasMultipleVisibleLayers = useHasMultipleVisibleLayers({
    activeVisualization,
    visualizationState: visualization.state,
    framePublicAPI,
  });
  const selectedLayerType =
    selectedLayerId && visualization.state
      ? activeVisualization?.getLayerType(selectedLayerId, visualization.state)
      : undefined;
  const isReferenceLineOrAnnotationLayer =
    selectedLayerType === LENS_LAYER_TYPES.REFERENCELINE ||
    selectedLayerType === LENS_LAYER_TYPES.ANNOTATIONS;
  const showSuggestions =
    !isReferenceLineOrAnnotationLayer && (!textBasedMode || !hasMultipleVisibleLayers);

  const showConvertToEsqlButton = useMemo(() => {
    return getLensFeatureFlags().enableEsqlConversion && !textBasedMode;
  }, [textBasedMode]);

  const {
    isConvertToEsqlButtonDisabled,
    convertToEsqlButtonTooltip,
    convertibleLayers,
    attributes: esqlConvertAttributes,
    failureReason: esqlConversionFailureReason,
  } = useEsqlConversionCheck(
    showConvertToEsqlButton,
    { attributes: currentAttributes, datasourceId, layerIds, visualization, activeVisualization },
    { framePublicAPI, coreStart, startDependencies }
  );

  const [isModalVisible, setIsModalVisible] = useState(false);

  const esqlConversionTelemetryProps = useMemo<
    Omit<LensEsqlConversionEventParams, 'event_name'>
  >(() => {
    const dataLayers = convertibleLayers.filter((layer) => layer.type === LENS_LAYER_TYPES.DATA);
    return {
      visualization_type: visualization.activeId ?? undefined,
      layer_count: dataLayers.length,
      has_query_annotations: convertibleLayers.some(
        (layer) => layer.type === LENS_LAYER_TYPES.ANNOTATIONS && layer.isConvertibleToEsql
      ),
      partial_rows: dataLayers.some((layer) => layer.conversionData.partialRows),
      is_new_panel: Boolean(isNewPanel),
    };
  }, [convertibleLayers, visualization.activeId, isNewPanel]);

  // Start of the conversion funnel: the editor was opened with the convert button shown
  useEffect(() => {
    const session = conversionFunnelSession.current;
    session.isAvailable = !isConvertToEsqlButtonDisabled;
    session.failureReason = esqlConversionFailureReason;
    if (!showConvertToEsqlButton || isLoading || session.opened) return;
    session.opened = true;
    reportEsqlConversionEvent(coreStart.analytics, {
      event_name: 'opened',
      visualization_type: visualization.activeId ?? undefined,
      is_new_panel: Boolean(isNewPanel),
    });
  }, [
    showConvertToEsqlButton,
    isLoading,
    isConvertToEsqlButtonDisabled,
    esqlConversionFailureReason,
    coreStart.analytics,
    visualization.activeId,
    isNewPanel,
  ]);

  // Report why the conversion is unavailable, once per reason in this flyout session
  useEffect(() => {
    if (
      !showConvertToEsqlButton ||
      isLoading ||
      !isConvertToEsqlButtonDisabled ||
      !esqlConversionFailureReason ||
      reportedUnavailableReasons.current.has(esqlConversionFailureReason)
    ) {
      return;
    }
    reportedUnavailableReasons.current.add(esqlConversionFailureReason);
    reportEsqlConversionEvent(coreStart.analytics, {
      event_name: 'unavailable',
      visualization_type: visualization.activeId ?? undefined,
      is_new_panel: Boolean(isNewPanel),
      failure_reason: esqlConversionFailureReason,
    });
  }, [
    showConvertToEsqlButton,
    isLoading,
    isConvertToEsqlButtonDisabled,
    esqlConversionFailureReason,
    coreStart.analytics,
    visualization.activeId,
    isNewPanel,
  ]);

  const closeModal = useCallback(() => setIsModalVisible(false), []);
  const showModal = useCallback(() => {
    conversionFunnelSession.current.clicked = true;
    reportEsqlConversionEvent(coreStart.analytics, {
      ...esqlConversionTelemetryProps,
      event_name: 'initiated',
    });
    setIsModalVisible(true);
  }, [coreStart.analytics, esqlConversionTelemetryProps]);
  const cancelModal = useCallback(() => {
    reportEsqlConversionEvent(coreStart.analytics, {
      ...esqlConversionTelemetryProps,
      event_name: 'cancelled',
    });
    closeModal();
  }, [closeModal, coreStart.analytics, esqlConversionTelemetryProps]);

  const handleConvertToEsql = useCallback(() => {
    closeModal();

    // This is just to satisfy TS, in practice we don't make the handler available
    // unless esqlConvertAttributes is defined
    if (!esqlConvertAttributes) return;

    reportEsqlConversionEvent(coreStart.analytics, {
      ...esqlConversionTelemetryProps,
      event_name: 'completed',
    });
    conversionTelemetryProps.current = esqlConversionTelemetryProps;

    // Update local attributes state - this triggers re-render of get_edit_lens_configuration
    // which will derive the new datasourceId (LENS_DATASOURCE_ID.TEXT_BASED) from the updated attributes
    // and recreate the Redux store with the correct datasource
    setCurrentAttributes?.(esqlConvertAttributes);

    // Also update the embeddable's attributes for persistence
    updateSuggestion?.(esqlConvertAttributes);
  }, [
    closeModal,
    setCurrentAttributes,
    updateSuggestion,
    esqlConvertAttributes,
    coreStart.analytics,
    esqlConversionTelemetryProps,
  ]);

  if (isLoading) return null;

  const toolbar = (
    <>
      <EuiFlexItem grow={false} data-test-subj="lnsVisualizationToolbar">
        <VisualizationToolbarWrapper framePublicAPI={framePublicAPI} isInlineEditing={true} />
      </EuiFlexItem>
      {addLayerButton ? <EuiFlexItem grow={false}>{addLayerButton}</EuiFlexItem> : null}
      {showConvertToEsqlButton ? (
        <EuiFlexItem grow={false}>
          <EuiToolTip position="top" content={convertToEsqlButtonTooltip}>
            <EuiButtonIcon
              color="success"
              display="base"
              size="s"
              iconType="code"
              aria-label={i18n.translate('xpack.lens.config.convertToEsqlLabel', {
                defaultMessage: 'Convert to ES|QL',
              })}
              isDisabled={isConvertToEsqlButtonDisabled}
              onClick={() => {
                showModal();
              }}
            />
          </EuiToolTip>
        </EuiFlexItem>
      ) : null}
    </>
  );

  const layerConfiguration = (
    <LayerConfiguration
      attributes={attributes}
      dataLoading$={dataLoading$}
      lensAdapters={lensAdapters}
      getUserMessages={getUserMessages}
      coreStart={coreStart}
      startDependencies={startDependencies}
      framePublicAPI={framePublicAPI}
      setIsInlineFlyoutVisible={setIsInlineFlyoutVisible}
      updateSuggestion={updateSuggestion}
      setCurrentAttributes={setCurrentAttributes}
      closeFlyout={closeFlyout}
      parentApi={parentApi}
      panelId={panelId}
      editorContainer={editorContainer.current || undefined}
      onTextBasedQueryStateChange={onTextBasedQueryStateChange}
    />
  );

  const layerTabs = (
    <LayerTabsWrapper
      attributes={attributes}
      coreStart={coreStart}
      uiActions={startDependencies.uiActions}
      framePublicAPI={framePublicAPI}
    />
  );

  // Example is the Discover editing where we dont want to render the text based editor on the panel, neither the suggestions (for now)
  if (hideTextBasedEditor && hidesSuggestions) {
    return (
      <>
        {isInlineFlyoutVisible && <EuiWindowEvent event="keydown" handler={onKeyDown} />}

        <FlyoutWrapper
          isInlineFlyoutVisible={isInlineFlyoutVisible}
          displayFlyoutHeader={displayFlyoutHeader}
          onCancel={onCancel}
          navigateToLensEditor={navigateToLensEditor}
          onApply={onApply}
          isScrollable
          isSaveable={isSaveable}
          isReadOnly={isReadOnly}
          applyButtonLabel={applyButtonLabel}
          applyButtonDisabledTooltip={applyButtonDisabledTooltip}
          toolbar={toolbar}
          layerTabs={layerTabs}
        >
          <LayerConfiguration
            // TODO: remove this once we support switching to any chart in Discover
            onlyAllowSwitchToSubtypes
            getUserMessages={getUserMessages}
            attributes={attributes}
            coreStart={coreStart}
            startDependencies={startDependencies}
            hasPadding
            framePublicAPI={framePublicAPI}
            setIsInlineFlyoutVisible={setIsInlineFlyoutVisible}
            updateSuggestion={updateSuggestion}
            setCurrentAttributes={setCurrentAttributes}
            closeFlyout={closeFlyout}
            parentApi={parentApi}
            panelId={panelId}
            onTextBasedQueryStateChange={onTextBasedQueryStateChange}
          />
        </FlyoutWrapper>
      </>
    );
  }

  return (
    <>
      {isInlineFlyoutVisible && <EuiWindowEvent event="keydown" handler={onKeyDown} />}
      <FlyoutWrapper
        isInlineFlyoutVisible={isInlineFlyoutVisible}
        displayFlyoutHeader={displayFlyoutHeader}
        onCancel={onCancel}
        navigateToLensEditor={navigateToLensEditor}
        onApply={onApply}
        isSaveable={isSaveable}
        isScrollable
        isReadOnly={isReadOnly}
        applyButtonLabel={applyButtonLabel}
        applyButtonDisabledTooltip={applyButtonDisabledTooltip}
        toolbar={toolbar}
        layerTabs={layerTabs}
      >
        <>
          {/* Flex container for the flyout content layout.
              Enables proper scroll behavior where accordion headers stay fixed
              and only the accordion content areas scroll independently. */}
          <EuiFlexGroup
            css={css`
              block-size: 100%;
              /* Reset min-block-size to allow flex items to shrink below content size */
              .euiFlexItem,
              .euiAccordion,
              .euiAccordion__triggerWrapper,
              .euiAccordion__childWrapper {
                min-block-size: 0;
              }
              /* Make accordions flex containers to enable content scrolling */
              .euiAccordion {
                display: flex;
                flex: 1;
                flex-direction: column;
              }
              /* When accordion is open, its content area takes remaining space */
              .euiAccordion-isOpen {
                .euiAccordion__childWrapper {
                  // Override euiAccordion__childWrapper blockSize only when ES|QL mode is enabled
                  block-size: auto ${textBasedMode ? '!important' : ''};
                  flex: 1;
                }
              }
              /* EUI sets overflow: hidden here. A vertical scroll on this box
                 also clips the chips drawn to the left of each row. */
              .euiAccordion__childWrapper {
                ${euiScrollBarStyles(euiTheme)}
                overflow: visible !important;
                pointer-events: none;
                > * {
                  pointer-events: auto;
                }
              }
              /* Advanced options nested accordion should not scroll independently */
              .lnsIndexPatternDimensionEditor-advancedOptions {
                .euiAccordion__childWrapper {
                  flex: none;
                  overflow: hidden !important;
                }
              }
            `}
            direction="column"
            gutterSize="none"
          >
            {/* Container for ES|QL editor - fixed height, doesn't grow */}
            <EuiFlexItem grow={false}>
              <EuiFlexGroup
                css={css`
                  > * {
                    flex-grow: 0;
                  }
                `}
                gutterSize="none"
                direction="column"
                ref={editorContainer}
              />
            </EuiFlexItem>
            {/* Visualization parameters accordion - grows when open to fill available space */}
            <EuiFlexItem
              grow={isReferenceLineOrAnnotationLayer || isLayerAccordionOpen ? 1 : false}
              css={css`
                .euiAccordion__childWrapper {
                  flex: ${isLayerAccordionOpen ? 1 : 'none'};
                }
                padding: ${isReferenceLineOrAnnotationLayer ? euiTheme.euiTheme.size.base : '0'}
                  ${euiTheme.euiTheme.size.base} 0;
              `}
            >
              {isReferenceLineOrAnnotationLayer ? (
                layerConfiguration
              ) : (
                <EuiAccordion
                  id="layer-configuration"
                  buttonContent={
                    <EuiTitle
                      size="xxs"
                      css={css`
                        padding: 2px;
                      `}
                    >
                      <h5>
                        {i18n.translate('xpack.lens.config.visualizationConfigurationLabel', {
                          defaultMessage: 'Visualization parameters',
                        })}
                      </h5>
                    </EuiTitle>
                  }
                  buttonProps={{
                    paddingSize: 'm',
                  }}
                  initialIsOpen={isLayerAccordionOpen}
                  forceState={isLayerAccordionOpen ? 'open' : 'closed'}
                  onToggle={(status) => {
                    if (status && isSuggestionsAccordionOpen) {
                      setIsSuggestionsAccordionOpen(!status);
                    }
                    if (status && isESQLResultsAccordionOpen) {
                      setIsESQLResultsAccordionOpen(!status);
                    }
                    setIsLayerAccordionOpen(!isLayerAccordionOpen);
                  }}
                >
                  {layerConfiguration}
                </EuiAccordion>
              )}
            </EuiFlexItem>

            {showSuggestions && (
              <EuiFlexItem
                grow={isSuggestionsAccordionOpen ? 1 : false}
                data-test-subj="InlineEditingSuggestions"
                css={css`
                  border-top: ${euiTheme.euiTheme.border.thin};
                  border-bottom: ${euiTheme.euiTheme.border.thin};
                  padding-left: ${euiTheme.euiTheme.size.base};
                  padding-right: ${euiTheme.euiTheme.size.base};
                  .euiAccordion__childWrapper {
                    flex: ${isSuggestionsAccordionOpen ? 1 : 'none'};
                  }
                `}
              >
                <SuggestionPanel
                  ExpressionRenderer={startDependencies.expressions.ReactExpressionRenderer}
                  frame={framePublicAPI}
                  core={coreStart}
                  nowProvider={startDependencies.data.nowProvider}
                  showOnlyIcons
                  wrapSuggestions
                  isAccordionOpen={isSuggestionsAccordionOpen}
                  toggleAccordionCb={(status) => {
                    if (!status && isLayerAccordionOpen) {
                      setIsLayerAccordionOpen(status);
                    }
                    if (status && isESQLResultsAccordionOpen) {
                      setIsESQLResultsAccordionOpen(!status);
                    }
                    setIsSuggestionsAccordionOpen(!isSuggestionsAccordionOpen);
                  }}
                />
              </EuiFlexItem>
            )}
          </EuiFlexGroup>
          {isModalVisible && esqlConvertAttributes ? (
            <ConvertToEsqlModal
              layers={convertibleLayers}
              onCancel={cancelModal}
              onConfirm={handleConvertToEsql}
            />
          ) : null}
        </>
      </FlyoutWrapper>
    </>
  );
}
