/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useEffect, useMemo, useRef } from 'react';
import type { UnifiedHistogramChartProps } from '@kbn/unified-histogram';
import { useScopedServices } from '../../../../components/scoped_services_provider';
import { useDiscoverServices } from '../../../../hooks/use_discover_services';
import { fetchEsql } from '../../data_fetching/fetch_esql';
import { useCurrentTabDataStateContainer } from '../../state_management/redux';
import type { HistogramComparisonContext } from '../../../../context_awareness/types';
import {
  useHistogramComparisonController,
  useOptionalObservable,
} from '../../hooks/use_histogram_comparison_state';

/** Connects the active profile's comparison to the histogram. */
export const useHistogramComparison = (
  context: HistogramComparisonContext
): UnifiedHistogramChartProps['comparison'] => {
  const { data, uiSettings } = useDiscoverServices();
  const { scopedProfilesManager } = useScopedServices();
  const { comparisonRequests } = useCurrentTabDataStateContainer().inspectorAdapters;
  const { query, esqlVariables, timeFieldName, isHistogramComparisonAvailable } = context;
  const controller = useHistogramComparisonController(context);
  // The profile can drop its controller before this hook sees the query that replaced it.
  const controllerRef = useRef(controller);
  if (controller) {
    controllerRef.current = controller;
  }
  const comparison$ = useMemo(
    () =>
      controller?.getComparison$((params) => {
        comparisonRequests.reset();
        return fetchEsql({
          ...params,
          data,
          uiSettings,
          scopedProfilesManager,
          inspectorAdapters: { requests: comparisonRequests },
        });
      }),
    [comparisonRequests, controller, data, scopedProfilesManager, uiSettings]
  );
  const comparison = useOptionalObservable(comparison$);

  useEffect(() => {
    if (comparison) {
      return () => comparisonRequests.reset();
    }
  }, [comparison, comparisonRequests]);

  useEffect(() => {
    if (query === undefined) {
      return;
    }
    controllerRef.current?.clearStaleSelection({
      query,
      esqlVariables,
      timeFieldName,
      isHistogramComparisonAvailable,
    });
  }, [controller, esqlVariables, isHistogramComparisonAvailable, query, timeFieldName]);

  // Replacing the histogram unmounts this hook. Cleaning up the effect above would also run when
  // its controller changes and would clear a selection that still applies.
  useEffect(() => {
    const storedController = controllerRef;
    return () => storedController.current?.clear();
  }, []);

  return comparison;
};
