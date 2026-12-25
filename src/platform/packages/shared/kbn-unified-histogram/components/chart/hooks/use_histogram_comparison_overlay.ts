/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import {
  TablesAdapter,
  type Datatable,
  type DefaultInspectorAdapters,
} from '@kbn/expressions-plugin/common';
import type { PublishingSubject } from '@kbn/presentation-publishing';
import type { RequestStatus } from '@kbn/inspector-plugin/public';
import type { LensAttributes } from '@kbn/lens-embeddable-utils';
import { useStableCallback } from '@kbn/react-hooks';
import type { UnifiedHistogramFetch$, UnifiedHistogramFetchParams } from '../../../types';
import {
  applyHistogramComparisonAttributes,
  canApplyHistogramComparison,
  embedHistogramTable,
  type HistogramComparison,
} from '../histogram_comparison';
import type { HistogramComparisonStatus } from '../histogram_comparison_badge';
import {
  getHistogramBucket,
  isHistogramComparisonTable,
  splitHistogramTable,
} from '../split_histogram_table';
import { type LensProps, type LensPropsContext, useLensProps } from './use_lens_props';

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

/** Comparison and static renders draw embedded tables, so only a query render reports its load. */
type RenderedLensMode = 'query' | 'comparison' | 'static';

const RequestStatusError: typeof RequestStatus.ERROR = 2;
const otherDocumentsLabel = i18n.translate('unifiedHistogram.comparison.otherDocuments', {
  defaultMessage: 'Other documents',
});

export interface HistogramComparisonOverlay {
  lensPropsContext: LensPropsContext | undefined;
  /** Lens props for the stacked comparison, or the held histogram while the next count loads. */
  overlayLensProps: LensProps | undefined;
  comparisonStatus: { key: string; status: HistogramComparisonStatus } | undefined;
  /** True while a comparison is selected or its render is still the last chart Lens loaded. */
  isEditBlocked: boolean;
}

/** Counts a selected subset on the loaded histogram and chooses the Lens props that draw it. */
export const useHistogramComparisonOverlay = ({
  fetch$,
  fetchParams,
  comparison,
  onQueryLoad,
}: {
  fetch$: UnifiedHistogramFetch$;
  fetchParams: UnifiedHistogramFetchParams;
  comparison: HistogramComparison | undefined;
  onQueryLoad: (
    isLoading: boolean,
    adapters: Partial<DefaultInspectorAdapters> | undefined,
    dataLoadingSubject$?: PublishingSubject<boolean | undefined>
  ) => void;
}): HistogramComparisonOverlay => {
  const { euiTheme } = useEuiTheme();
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
  }>({ fetchParams: undefined, attributes: undefined, mode: 'query' });
  // A comparison render has to be replaced by a plain histogram before Edit is safe.
  const [plainHistogramRequired, setPlainHistogramRequired] = useState(false);

  const onLensLoad = useStableCallback(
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
      if (mode !== 'query') {
        // A comparison execution has started. A later plain load is what makes Edit safe again.
        if (mode === 'comparison') {
          setPlainHistogramRequired(true);
        }
        return;
      }

      const lensRequest = adapters?.requests?.getRequests()[0];
      const requestFailed = lensRequest?.status === RequestStatusError;
      const reportedTable = Object.values(adapters?.tables?.tables ?? {})[0];

      // A comparison completion can arrive after the chart has returned to query mode.
      // A failed query request can still carry that table because Lens did not replace it.
      if (!isLoading && !requestFailed && isHistogramComparisonTable(reportedTable)) {
        return;
      }

      if (!isLoading || requestFailed) {
        setPlainHistogramRequired(false);
      }

      onQueryLoad(
        isLoading,
        requestFailed && isHistogramComparisonTable(reportedTable)
          ? { ...(adapters ?? {}), tables: new TablesAdapter() }
          : adapters,
        dataLoadingSubject$
      );

      // A missing result for this fetch means it is still loading. Record only a finished, current load.
      if (isLoading || !loadAttributes || loadFetchParams !== fetchParams) {
        return;
      }
      const source = { fetchParams: loadFetchParams, attributes: loadAttributes };
      setHistogramLoad(
        reportedTable && !requestFailed
          ? { outcome: 'loaded', table: reportedTable, ...source }
          : { outcome: 'unavailable', ...source }
      );
    }
  );

  const lensPropsContext = useLensProps({
    fetch$,
    onLoad: onLensLoad,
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

  // Switching comparisons keeps drawing the loaded table. A query render would rerun Lens, save a new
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
      : 'query';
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

  return {
    lensPropsContext,
    overlayLensProps: comparisonLensProps ?? staticBaseLensProps,
    comparisonStatus,
    isEditBlocked: Boolean(comparison) || plainHistogramRequired,
  };
};
