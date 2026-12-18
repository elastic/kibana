/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { DataView } from '@kbn/data-views-plugin/public';
import type { AggregateQuery } from '@kbn/es-query';
import type { ESQLRow } from '@kbn/es-types';
import { formatESQLColumns, getESQLAdHocDataview } from '@kbn/esql-utils';

import type { DataFederationKibanaServices } from '../../types';
import { toError } from '../es_error_details';
import {
  SIMULATED_ERROR_DELAY_MS,
  isSimulatedError,
  type SimulatedErrorId,
  type SimulatedErrorScenario,
} from '../prototype_error_states';
import { SAMPLE_PREVIEW_COLUMNS, SAMPLE_PREVIEW_ROWS } from './sample_preview_data';

export interface DatasetPreviewResult {
  columns: ReturnType<typeof formatESQLColumns>;
  dataView: DataView;
  query: AggregateQuery;
  rows: ESQLRow[];
}

export interface DatasetPreviewState {
  isLoading: boolean;
  error?: Error;
  /** Prototype only: a mock failure picked from the app header menu. */
  simulatedError?: SimulatedErrorId;
  result?: DatasetPreviewResult;
}

export interface UseDatasetPreviewResult extends DatasetPreviewState {
  refresh: () => void;
}

/**
 * Returns the bundled sample results of an ES|QL query in the shape the ES|QL data grid renders,
 * so the preview does not depend on an index in the cluster. Nothing loads until `isEnabled` is true.
 */
export const useDatasetPreview = (
  esqlQuery: string,
  isEnabled: boolean,
  simulatedScenario: SimulatedErrorScenario = 'none'
): UseDatasetPreviewResult => {
  const {
    services: { data },
  } = useKibana<DataFederationKibanaServices>();
  const [state, setState] = useState<DatasetPreviewState>({ isLoading: isEnabled });
  const [refreshCount, setRefreshCount] = useState(0);
  const refresh = useCallback(() => setRefreshCount((count) => count + 1), []);

  useEffect(() => {
    if (!isEnabled) {
      return;
    }

    const abortController = new AbortController();
    const { signal } = abortController;

    const runPreview = async () => {
      setState(({ result }) => ({ isLoading: true, result }));
      if (isSimulatedError(simulatedScenario)) {
        await new Promise((resolve) => setTimeout(resolve, SIMULATED_ERROR_DELAY_MS));
        if (!signal.aborted) {
          setState({ isLoading: false, simulatedError: simulatedScenario });
        }
        return;
      }
      try {
        const dataView = await getESQLAdHocDataview({
          dataViewsService: data.dataViews,
          options: { allowNoIndex: true, skipFetchFields: true },
          query: esqlQuery,
        });
        if (signal.aborted) {
          return;
        }
        setState({
          isLoading: false,
          result: {
            columns: formatESQLColumns(SAMPLE_PREVIEW_COLUMNS),
            dataView,
            query: { esql: esqlQuery },
            rows: SAMPLE_PREVIEW_ROWS,
          },
        });
      } catch (error) {
        if (!signal.aborted) {
          setState({ isLoading: false, error: toError(error) });
        }
      }
    };

    runPreview();

    return () => abortController.abort();
  }, [data, esqlQuery, isEnabled, refreshCount, simulatedScenario]);

  return useMemo(() => ({ ...state, refresh }), [state, refresh]);
};
