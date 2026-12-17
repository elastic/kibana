/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ReactElement } from 'react';
import React, {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { IconButtonGroupProps } from '@kbn/shared-ux-button-toolbar';
import {
  EuiDelayRender,
  EuiFlexGroup,
  EuiFlexItem,
  EuiProgress,
  EuiSpacer,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { ApproximationBadge } from '@kbn/esql-browser';
import type {
  EmbeddableComponentProps,
  LensEmbeddableInput,
  LensEmbeddableOutput,
  TypedLensByValueInput,
} from '@kbn/lens-plugin/public';
import type { TimeRange } from '@kbn/es-query';
import {
  TablesAdapter,
  type Datatable,
  type DefaultInspectorAdapters,
} from '@kbn/expressions-plugin/common';
import type { DataViewField } from '@kbn/data-views-plugin/public';
import { apiPublishesEsql } from '@kbn/presentation-publishing';
import type { PublishingSubject } from '@kbn/presentation-publishing';
import { RequestAdapter, type RequestStatus } from '@kbn/inspector-plugin/public';
import type { IKibanaSearchResponse } from '@kbn/search-types';
import type { estypes } from '@elastic/elasticsearch';
import { useStableCallback } from '@kbn/react-hooks';
import type { DataSource } from '@kbn/data-source';
import type { LensAttributes } from '@kbn/lens-embeddable-utils';
import { Histogram } from './histogram';
import type {
  UnifiedHistogramBucketInterval,
  UnifiedHistogramChartContext,
  UnifiedHistogramChartLoadEvent,
  UnifiedHistogramFetch$,
  UnifiedHistogramFetchParams,
  UnifiedHistogramHitsContext,
  UnifiedHistogramLensActionsOptions,
  UnifiedHistogramServices,
  UnifiedHistogramSuggestionContext,
  LensVisServiceState,
} from '../../types';
import { UnifiedHistogramFetchStatus, UnifiedHistogramSuggestionType } from '../../types';
import { BreakdownFieldSelector } from './breakdown_field_selector';
import { TimeIntervalSelector } from './time_interval_selector';
import { useTotalHits } from './hooks/use_total_hits';
import { useChartStyles } from './hooks/use_chart_styles';
import { ChartConfigPanel } from './chart_config_panel';
import { useEditVisualization } from './hooks/use_edit_visualization';
import type { LensVisService } from '../../services/lens_vis_service';
import { removeTablesFromLensAttributes } from '../../utils/lens_vis_from_table';
import { useLensProps } from './hooks/use_lens_props';
import { buildBucketInterval } from './utils/build_bucket_interval';
import { ChartSectionTemplate } from './chart_section_template';
import {
  applyHistogramComparisonAttributes,
  canApplyHistogramComparison,
  embedHistogramTable,
} from './histogram_comparison';
import {
  getHistogramBucket,
  isHistogramComparisonTable,
  splitHistogramTable,
  type HistogramComparisonCount,
} from './split_histogram_table';
import {
  HistogramComparisonBadge,
  type HistogramComparisonStatus,
} from './histogram_comparison_badge';
import { syncInspectorRequests } from './sync_inspector_requests';

/** What the chart shows, for consumers adding their own toolbar actions. */
export interface UnifiedHistogramChartActionContext {
  /** The Lens attributes without their embedded ES|QL result tables. */
  attributes: TypedLensByValueInput['attributes'];
  relativeTimeRange: TimeRange;
}

export interface UnifiedHistogramChartProps {
  isChartAvailable: boolean;
  /**
   * True when the rendered chart can draw a stacked comparison.
   */
  isHistogramComparisonAvailable: boolean;
  hiddenPanel?: boolean;
  services: UnifiedHistogramServices;
  lensVisService: LensVisService;
  lensVisServiceState: LensVisServiceState;
  hits: UnifiedHistogramHitsContext | undefined;
  chart: UnifiedHistogramChartContext | undefined;
  renderToggleActions: () => ReactElement | undefined;
  disableTriggers?: LensEmbeddableInput['disableTriggers'];
  disabledActions?: LensEmbeddableInput['disabledActions'];
  fetch$: UnifiedHistogramFetch$;
  fetchParams: UnifiedHistogramFetchParams;
  lensAdapters: UnifiedHistogramChartLoadEvent['adapters'] | undefined;
  dataLoading$: LensEmbeddableOutput['dataLoading$'] | undefined;
  isChartLoading?: boolean;
  onChartHiddenChange?: (chartHidden: boolean) => void;
  onTimeIntervalChange?: (timeInterval: string) => void;
  onBreakdownFieldChange?: (breakdownField: DataViewField | undefined) => void;
  onTotalHitsChange?: (status: UnifiedHistogramFetchStatus, result?: number | Error) => void;
  onChartLoad?: (event: UnifiedHistogramChartLoadEvent) => void;
  onFilter?: LensEmbeddableInput['onFilter'];
  onBrushEnd?: LensEmbeddableInput['onBrushEnd'];
  withDefaultActions?: EmbeddableComponentProps['withDefaultActions'];
  withLensActions?: boolean;
  lensActionsOptions?: UnifiedHistogramLensActionsOptions;
  onApiAvailable?: EmbeddableComponentProps['onApiAvailable'];
  /** Extra toolbar buttons for the rendered chart. */
  getAdditionalActions?: (
    context: UnifiedHistogramChartActionContext
  ) => IconButtonGroupProps['buttons'];
  /**
   * Selected subset counted on the histogram's own buckets and drawn as a stacked bar.
   */
  comparison?: {
    key: string;
    /**
     * Legend name of the selected series.
     */
    label: string;
    /**
     * Full description of the selection, shown in the toolbar badge.
     */
    description: string;
    /**
     * Explains why the counts are an estimate. Marks them approximate even when they fit the bars.
     */
    approximateReason?: string;
    /**
     * Counts the subset with the request params that produced the loaded histogram.
     * Buckets `timeField` by `interval` and returns each bucket keyed by `timeColumn`.
     */
    loadCounts: (params: {
      fetchParams: UnifiedHistogramFetchParams;
      timeField: string;
      timeColumn: string;
      interval: string;
      signal: AbortSignal;
    }) => Promise<HistogramComparisonCount[]>;
    onClear: () => void;
  };
}

interface HistogramSource {
  fetchParams: UnifiedHistogramFetchParams;
  attributes: LensAttributes;
}

interface LoadedHistogram extends HistogramSource {
  table: Datatable;
}

/** The current fetch has either a usable table or a finished load that cannot be compared. */
type HistogramLoad =
  | (LoadedHistogram & { outcome: 'loaded' })
  | (HistogramSource & { outcome: 'unavailable' });

/** Comparison and static renders draw embedded tables, so only a live render reports its load. */
type RenderedLensMode = 'live' | 'comparison' | 'static';

const RequestStatusError: typeof RequestStatus.ERROR = 2;
const otherDocumentsLabel = i18n.translate('unifiedHistogram.comparison.otherDocuments', {
  defaultMessage: 'Other documents',
});
const clearComparisonToEditLabel = i18n.translate(
  'unifiedHistogram.editVisualizationClearComparison',
  {
    defaultMessage: 'Clear the comparison to edit the visualization.',
  }
);
const HistogramMemoized = memo(Histogram);

export function UnifiedHistogramChart({
  isChartAvailable,
  isHistogramComparisonAvailable,
  services,
  hits,
  chart,
  lensVisService,
  lensVisServiceState,
  renderToggleActions,
  fetch$,
  fetchParams,
  lensAdapters,
  dataLoading$,
  isChartLoading,
  onChartHiddenChange,
  onTimeIntervalChange,
  onBreakdownFieldChange,
  onTotalHitsChange,
  onChartLoad,
  onApiAvailable: consumerOnApiAvailable,
  comparison,
  withLensActions = true,
  lensActionsOptions,
  getAdditionalActions,
  ...histogramProps
}: UnifiedHistogramChartProps) {
  const { euiTheme } = useEuiTheme();
  const lensVisServiceCurrentSuggestionContext = lensVisServiceState.currentSuggestionContext;
  const visContext = lensVisServiceState.visContext;
  const currentSuggestion = lensVisServiceCurrentSuggestionContext?.suggestion;

  const [isSaveModalVisible, setIsSaveModalVisible] = useState(false);
  const [isFlyoutVisible, setIsFlyoutVisible] = useState(false);
  const [isApproximationApplied, setIsApproximationApplied] = useState(false);
  const approximationSubscription = useRef<{ unsubscribe: () => void } | undefined>(undefined);

  useEffect(() => {
    return () => approximationSubscription.current?.unsubscribe();
  }, []);

  const onApiAvailable = useCallback(
    (api: unknown) => {
      approximationSubscription.current?.unsubscribe();
      if (apiPublishesEsql(api)) {
        approximationSubscription.current = api.approximationApplied$.subscribe((value) => {
          setIsApproximationApplied(Boolean(value));
        });
      }
      consumerOnApiAvailable?.(api);
    },
    [consumerOnApiAvailable]
  );

  const chartVisible =
    isChartAvailable && !!chart && !chart.hidden && !!visContext && !!visContext?.attributes;

  const lensSaveModalInitialInput = useMemo(() => {
    if (!visContext?.attributes) {
      return undefined;
    }
    const withTablesRemoved = removeTablesFromLensAttributes(visContext.attributes);
    return {
      ...withTablesRemoved,
      attributes: {
        ...withTablesRemoved.attributes,
        title: '',
      },
    };
  }, [visContext?.attributes]);

  const {
    dataSource,
    query,
    timeRange,
    relativeTimeRange,
    abortController,
    controlsState,
    breakdown,
  } = fetchParams;
  const isEsql = dataSource.kind === 'esql';
  const hasLensSuggestions = Boolean(
    isEsql &&
    lensVisServiceCurrentSuggestionContext?.type === UnifiedHistogramSuggestionType.lensSuggestion
  );
  useTotalHits({
    services,
    hits,
    chartVisible,
    fetch$,
    abortController,
    onTotalHitsChange,
  });

  const [bucketInterval, setBucketInterval] = useState<UnifiedHistogramBucketInterval>();
  const [histogramLoad, setHistogramLoad] = useState<HistogramLoad>();
  const [comparisonAttributes, setComparisonAttributes] = useState<{
    key: string;
    histogram: LoadedHistogram;
    attributes: LensAttributes;
  }>();
  // The histogram the last overlay was built from. It survives switching comparisons, not a new load.
  const [comparedHistogram, setComparedHistogram] = useState<LoadedHistogram>();
  const [comparisonStatus, setComparisonStatus] = useState<{
    key: string;
    status: HistogramComparisonStatus;
  }>();
  // Lens keeps the `onLoad` it was mounted with, so each load is attributed to what was last rendered.
  const renderedLensRef = useRef<{
    fetchParams: UnifiedHistogramFetchParams | undefined;
    attributes: LensAttributes | undefined;
    mode: RenderedLensMode;
  }>({ fetchParams: undefined, attributes: undefined, mode: 'live' });
  const baseRequestsRef = useRef<RequestAdapter | undefined>(undefined);
  const [plainHistogramRequired, setPlainHistogramRequired] = useState(false);
  const onLoad = useStableCallback(
    (
      isLoading: boolean,
      adapters: Partial<DefaultInspectorAdapters> | undefined,
      dataLoadingSubject$?: PublishingSubject<boolean | undefined>
    ) => {
      const {
        fetchParams: loadFetchParams,
        attributes: loadAttributes,
        mode,
      } = renderedLensRef.current;
      if (mode !== 'live') {
        // A comparison execution has started. A later plain load is what makes Edit safe again.
        if (mode === 'comparison') {
          setPlainHistogramRequired(true);
        }
        return;
      }

      const lensRequest = adapters?.requests?.getRequests()[0];
      const requestFailed = lensRequest?.status === RequestStatusError;
      const reportedTable = Object.values(adapters?.tables?.tables ?? {})[0];
      const json = lensRequest?.response?.json as
        | IKibanaSearchResponse<estypes.SearchResponse>
        | undefined;
      const response = json?.rawResponse;

      // A comparison completion can arrive after the chart has returned to live mode.
      // A failed live request can still carry that table because Lens did not replace it.
      if (!isLoading && !requestFailed && isHistogramComparisonTable(reportedTable)) {
        return;
      }

      const publishBaseInspector = (
        histogramDataLoading$: PublishingSubject<boolean | undefined> | undefined,
        includeDataLoading: boolean
      ) => {
        const baseRequests = (baseRequestsRef.current ??= new RequestAdapter());
        syncInspectorRequests(adapters?.requests, baseRequests);
        if (!isLoading || requestFailed) {
          setPlainHistogramRequired(false);
        }
        onChartLoad?.({
          adapters: {
            ...(adapters ?? {}),
            requests: baseRequests,
            // Keep the editor's tables adapter, without publishing comparison rows from a failed load.
            ...(requestFailed && isHistogramComparisonTable(reportedTable)
              ? { tables: new TablesAdapter() }
              : {}),
          },
          ...(includeDataLoading ? { dataLoading$: histogramDataLoading$ } : {}),
        });
      };

      // A missing result for this fetch means it is still loading. Record only a finished, current load.
      const recordHistogramLoad = (table: Datatable | undefined) => {
        // A comparison completion can arrive after Compare is cleared. Saving it would split it again.
        if (
          isLoading ||
          !loadAttributes ||
          loadFetchParams !== fetchParams ||
          isHistogramComparisonTable(table)
        ) {
          return;
        }
        const source = { fetchParams: loadFetchParams, attributes: loadAttributes };
        setHistogramLoad(
          table ? { outcome: 'loaded', table, ...source } : { outcome: 'unavailable', ...source }
        );
      };

      if (requestFailed) {
        onTotalHitsChange?.(UnifiedHistogramFetchStatus.error, undefined);
        publishBaseInspector(undefined, false);
        recordHistogramLoad(undefined);
        return;
      }

      const adapterTables = adapters?.tables?.tables;
      const totalHits = computeTotalHits(hasLensSuggestions, adapterTables, dataSource);

      if (response?._shards?.failed || response?.timed_out) {
        onTotalHitsChange?.(UnifiedHistogramFetchStatus.error, totalHits);
      } else {
        onTotalHitsChange?.(
          isLoading ? UnifiedHistogramFetchStatus.loading : UnifiedHistogramFetchStatus.complete,
          totalHits ?? hits?.total
        );
      }

      if (response) {
        const newBucketInterval = buildBucketInterval({
          data: services.data,
          dataSource,
          timeInterval: chart?.timeInterval,
          timeRange,
          response,
        });

        setBucketInterval(newBucketInterval);
      }

      publishBaseInspector(dataLoadingSubject$, true);

      recordHistogramLoad(reportedTable);
    }
  );

  const lensPropsContext = useLensProps({
    fetch$,
    onLoad,
  });
  const baseAttributes = lensPropsContext?.lensProps.attributes;
  // `fetchParams` is replaced on every fetch, so identity ties the outcome to the current request.
  // The attributes must match too, so an old table is never drawn with a different visualization.
  const currentLoad =
    histogramLoad?.fetchParams === fetchParams && histogramLoad.attributes === baseAttributes
      ? histogramLoad
      : undefined;
  const currentHistogram = currentLoad?.outcome === 'loaded' ? currentLoad : undefined;
  const comparisonLensProps = useMemo(() => {
    if (
      !lensPropsContext ||
      !comparison ||
      comparisonAttributes?.key !== comparison.key ||
      comparisonAttributes.histogram !== currentHistogram
    ) {
      return;
    }
    return { ...lensPropsContext.lensProps, attributes: comparisonAttributes.attributes };
  }, [comparison, comparisonAttributes, currentHistogram, lensPropsContext]);
  // Switching comparisons keeps drawing the loaded table. Going live would rerun Lens, save a new
  // histogram, and restart the next comparison's count.
  const staticBaseLensProps = useMemo(() => {
    if (
      !lensPropsContext ||
      !comparison ||
      comparisonLensProps ||
      !currentHistogram ||
      comparedHistogram !== currentHistogram
    ) {
      return;
    }
    const attributes = embedHistogramTable({
      attributes: currentHistogram.attributes,
      table: currentHistogram.table,
    });
    return attributes && { ...lensPropsContext.lensProps, attributes };
  }, [comparedHistogram, comparison, comparisonLensProps, currentHistogram, lensPropsContext]);
  // Layout effects run before paint and before Lens applies new attributes, so loads see this render.
  const renderedFetchParams = lensPropsContext?.fetchParams;
  const renderedMode: RenderedLensMode = comparisonLensProps
    ? 'comparison'
    : staticBaseLensProps
      ? 'static'
      : 'live';
  useLayoutEffect(() => {
    renderedLensRef.current = {
      fetchParams: renderedFetchParams,
      attributes: baseAttributes,
      mode: renderedMode,
    };
  }, [baseAttributes, renderedFetchParams, renderedMode]);

  const overlayColor = euiTheme.colors.vis.euiColorVis8;
  const remainderColor = euiTheme.colors.vis.euiColorVis0;
  useEffect(() => {
    if (!comparison) {
      return;
    }

    const { key, label, loadCounts } = comparison;
    const reportStatus = (status: HistogramComparisonStatus) =>
      setComparisonStatus({ key, status });
    if (currentLoad?.outcome === 'unavailable') {
      reportStatus('unavailable');
      return;
    }
    if (!currentHistogram || !baseAttributes) {
      reportStatus('loading');
      return;
    }

    const bucket = getHistogramBucket(currentHistogram.table);
    const { timeFieldName } = currentHistogram.fetchParams.dataSource;
    if (
      !bucket ||
      !timeFieldName ||
      currentHistogram.fetchParams.breakdown?.field ||
      !canApplyHistogramComparison(baseAttributes)
    ) {
      reportStatus('unavailable');
      return;
    }

    reportStatus('loading');
    const controller = new AbortController();
    loadCounts({
      fetchParams: currentHistogram.fetchParams,
      timeField: timeFieldName,
      ...bucket,
      signal: controller.signal,
    })
      .then((counts) => {
        if (controller.signal.aborted) {
          return;
        }
        const split = splitHistogramTable({
          table: currentHistogram.table,
          timeColumn: bucket.timeColumn,
          counts,
          label,
          remainderLabel: otherDocumentsLabel,
        });
        const attributes =
          split &&
          applyHistogramComparisonAttributes({
            attributes: baseAttributes,
            table: split.table,
            colors: { overlay: overlayColor, remainder: remainderColor },
          });
        if (!split || !attributes) {
          reportStatus('unavailable');
          return;
        }
        setComparisonAttributes({ key, histogram: currentHistogram, attributes });
        setComparedHistogram(currentHistogram);
        reportStatus(comparison.approximateReason || split.approximate ? 'approximate' : 'applied');
      })
      .catch((error: { name?: string }) => {
        if (!controller.signal.aborted && error?.name !== 'AbortError') {
          reportStatus('unavailable');
        }
      });

    return () => {
      controller.abort();
      setComparisonAttributes(undefined);
    };
  }, [baseAttributes, comparison, currentHistogram, currentLoad, overlayColor, remainderColor]);

  const { chartToolbarCss, histogramCss } = useChartStyles(chartVisible);

  const onSuggestionContextEdit = useCallback(
    (editedSuggestionContext: UnifiedHistogramSuggestionContext | undefined) => {
      lensVisService.onSuggestionEdited({
        editedSuggestionContext,
      });
    },
    [lensVisService]
  );

  useEffect(() => {
    // Closing drops the panel without reverting edits. Cancel is what restores the previous chart.
    if ((!chartVisible || comparison) && isFlyoutVisible) {
      setIsFlyoutVisible(false);
    }
  }, [chartVisible, comparison, isFlyoutVisible]);

  const onEditVisualization = useEditVisualization({
    services,
    dataSource,
    relativeTimeRange,
    lensAttributes: visContext?.attributes,
    lensEditorOptions: lensActionsOptions?.navigation,
  });

  const toolbarToggleActions = useMemo(() => renderToggleActions(), [renderToggleActions]);

  const toolbarSelectors = useMemo(
    () => [
      chartVisible && !isEsql && !!onTimeIntervalChange ? (
        <TimeIntervalSelector chart={chart} onTimeIntervalChange={onTimeIntervalChange} />
      ) : null,
      <div>
        {chartVisible && breakdown && (
          <BreakdownFieldSelector
            dataSource={dataSource}
            breakdown={breakdown}
            onBreakdownFieldChange={onBreakdownFieldChange}
          />
        )}
      </div>,
    ],
    [
      chartVisible,
      isEsql,
      onTimeIntervalChange,
      chart,
      breakdown,
      dataSource,
      onBreakdownFieldChange,
    ]
  );

  const a11yCommonProps = {
    id: 'unifiedHistogramCollapsablePanel',
  };

  if (!chartVisible) {
    return <div {...a11yCommonProps} data-test-subj="unifiedHistogramChartPanelHidden" />;
  }

  const LensSaveModalComponent = services.lens.SaveModalComponent;

  const canCustomizeVisualization =
    isEsql &&
    currentSuggestion &&
    [
      UnifiedHistogramSuggestionType.lensSuggestion,
      UnifiedHistogramSuggestionType.histogramForESQL,
    ].includes(lensVisServiceCurrentSuggestionContext?.type);

  const canEditVisualizationOnTheFly = canCustomizeVisualization && chartVisible;
  const canSaveVisualization =
    canEditVisualizationOnTheFly && services.capabilities.dashboard_v2?.showWriteControls;

  const actions: IconButtonGroupProps['buttons'] = [];

  const editBlockedByComparison = Boolean(comparison) || plainHistogramRequired;
  if (withLensActions && canEditVisualizationOnTheFly) {
    const editLabel = i18n.translate('unifiedHistogram.editVisualizationButton', {
      defaultMessage: 'Edit visualization',
    });
    actions.push({
      label: editLabel,
      toolTipContent: editBlockedByComparison ? clearComparisonToEditLabel : editLabel,
      iconType: 'pencil',
      isDisabled: isFlyoutVisible || editBlockedByComparison,
      'data-test-subj': 'unifiedHistogramEditFlyoutVisualization',
      onClick: () => setIsFlyoutVisible(true),
    });
  } else if (withLensActions && onEditVisualization) {
    const editLabel = i18n.translate('unifiedHistogram.editVisualizationButton', {
      defaultMessage: 'Edit visualization',
    });
    actions.push({
      label: editLabel,
      toolTipContent: editLabel,
      iconType: 'pencil',
      'data-test-subj': 'unifiedHistogramEditVisualization',
      onClick: onEditVisualization,
    });
  }

  if (withLensActions && canSaveVisualization) {
    const saveLabel = i18n.translate('unifiedHistogram.saveVisualizationButton', {
      defaultMessage: 'Save visualization to dashboard',
    });
    actions.push({
      label: saveLabel,
      toolTipContent: saveLabel,
      iconType: 'addToDashboard',
      'data-test-subj': 'unifiedHistogramSaveVisualization',
      onClick: () => setIsSaveModalVisible(true),
    });
  }

  if (getAdditionalActions && visContext?.attributes) {
    actions.push(
      ...getAdditionalActions({
        attributes: removeTablesFromLensAttributes(visContext.attributes).attributes,
        relativeTimeRange,
      })
    );
  }

  const showComparison = chartVisible && isHistogramComparisonAvailable && !!comparison;

  return (
    <>
      <ChartSectionTemplate
        {...a11yCommonProps}
        toolbarCss={chartToolbarCss}
        toolbar={{
          toggleActions: toolbarToggleActions,
          leftSide: toolbarSelectors,
          rightSide: chartVisible ? actions : [],
          additionalControls: {
            shrinkPrependRight: showComparison,
            prependRight: (
              <EuiFlexGroup
                alignItems="center"
                gutterSize="s"
                responsive={false}
                css={css({ marginRight: euiTheme.size.xs })}
              >
                <EuiFlexItem grow={false}>
                  <ApproximationBadge
                    isApproximationApplied={chartVisible && isApproximationApplied}
                    data-test-subj="unifiedHistogramApproximationApplied"
                  />
                </EuiFlexItem>
                {showComparison ? (
                  <EuiFlexItem grow={false} css={css({ minWidth: 0 })}>
                    <HistogramComparisonBadge
                      description={comparison.description}
                      explanation={comparison.approximateReason}
                      status={
                        comparisonStatus?.key === comparison.key
                          ? comparisonStatus.status
                          : 'loading'
                      }
                      onClear={comparison.onClear}
                    />
                  </EuiFlexItem>
                ) : null}
              </EuiFlexGroup>
            ),
          },
        }}
      >
        {chartVisible && (
          <>
            <section
              tabIndex={-1}
              aria-label={i18n.translate('unifiedHistogram.histogramOfFoundDocumentsAriaLabel', {
                defaultMessage: 'Histogram of found documents',
              })}
              css={histogramCss}
              data-test-subj="unifiedHistogramRendered"
            >
              {isChartLoading && (
                /*
                 There are 2 different loaders which can appear above the chart. One is from the embeddable and one is from the UnifiedHistogram.
                 The idea is to show UnifiedHistogram loader until we get a new query params which would trigger the embeddable loader.
                 Updates to the time range can come earlier than the query updates which we delay on purpose for text based mode,
                 this is why it might get both loaders. We should find a way to resolve that better.
               */
                <EuiDelayRender delay={500} data-test-subj="unifiedHistogramProgressBar">
                  <EuiProgress size="xs" color="accent" position="absolute" />
                </EuiDelayRender>
              )}
              {lensPropsContext && (
                <HistogramMemoized
                  services={services}
                  dataSource={dataSource}
                  chart={chart}
                  bucketInterval={bucketInterval}
                  visContext={visContext}
                  abortController={abortController}
                  {...histogramProps}
                  requestData={lensPropsContext.requestData}
                  lensProps={
                    comparisonLensProps ?? staticBaseLensProps ?? lensPropsContext.lensProps
                  }
                  onApiAvailable={onApiAvailable}
                />
              )}
            </section>
            <EuiSpacer size="s" />
          </>
        )}
      </ChartSectionTemplate>
      {canSaveVisualization && isSaveModalVisible && lensSaveModalInitialInput && (
        <LensSaveModalComponent
          initialInput={lensSaveModalInitialInput}
          onSave={() => {}}
          onClose={() => setIsSaveModalVisible(false)}
          isSaveable={false}
          controlsState={controlsState}
          telemetrySource={lensActionsOptions?.telemetrySource}
        />
      )}
      {isFlyoutVisible && !!visContext && !!lensVisServiceCurrentSuggestionContext && (
        <ChartConfigPanel
          services={services}
          visContext={visContext}
          lensAdapters={lensAdapters}
          dataLoading$={dataLoading$}
          isFlyoutVisible={isFlyoutVisible}
          setIsFlyoutVisible={setIsFlyoutVisible}
          dataSource={dataSource}
          query={query}
          currentSuggestionContext={lensVisServiceCurrentSuggestionContext}
          onSuggestionContextEdit={onSuggestionContextEdit}
          isApproximate={fetchParams.isApproximate}
        />
      )}
    </>
  );
}

const computeTotalHits = (
  hasLensSuggestions: boolean,
  adapterTables:
    | {
        [key: string]: Datatable;
      }
    | undefined,
  dataSource: DataSource
) => {
  const isEsql = dataSource.kind === 'esql';
  if (isEsql && hasLensSuggestions) {
    return Object.values(adapterTables ?? {})?.[0]?.rows?.length;
  } else if (isEsql && !hasLensSuggestions) {
    // ES|QL histogram case
    const rows = Object.values(adapterTables ?? {})?.[0]?.rows;
    if (!rows) {
      return undefined;
    }
    let rowsCount = 0;
    rows.forEach((r) => {
      rowsCount += r.results;
    });
    return rowsCount;
  } else {
    return adapterTables?.unifiedHistogram?.meta?.statistics?.totalCount;
  }
};
