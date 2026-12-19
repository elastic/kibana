/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useEffect, useMemo } from 'react';
import type { UnifiedHistogramChartProps } from '@kbn/unified-histogram';
import { useScopedServices } from '../../../../components/scoped_services_provider';
import { useDiscoverServices } from '../../../../hooks/use_discover_services';
import { fetchEsql } from '../../data_fetching/fetch_esql';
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
  const controller = useHistogramComparisonController(context);
  const comparison$ = useMemo(
    () =>
      controller?.getComparison$((params) =>
        fetchEsql({ ...params, data, uiSettings, scopedProfilesManager })
      ),
    [controller, data, scopedProfilesManager, uiSettings]
  );
  const comparison = useOptionalObservable(comparison$);

  useEffect(() => comparison?.removeRequests, [comparison]);
  return comparison;
};
