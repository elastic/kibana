/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useMemo, useState } from 'react';
import type {
  QueryDslQueryContainer,
  AggregationsCardinalityAggregate,
  SearchResponseBody,
} from '@elastic/elasticsearch/lib/api/types';
import usePrevious from 'react-use/lib/usePrevious';
import { useCancellableSearch } from '@kbn/ml-cancellable-search';
import { useChangePointDetectionControlsContext } from './change_point_detection_context';
import { useDataSource } from '../../hooks/use_data_source';
import { useAiopsAppContext } from '../../hooks/use_aiops_app_context';

/**
 * Gets the cardinality of the selected split field
 * @param splitField
 * @param query
 */
export function useSplitFieldCardinality(
  splitField: string | undefined,
  query: QueryDslQueryContainer
) {
  const { cps, data } = useAiopsAppContext();
  const prevSplitField = usePrevious(splitField);
  const { splitFieldsOptions } = useChangePointDetectionControlsContext();

  const [cardinality, setCardinality] = useState<number | null>(null);
  const { dataView } = useDataSource();

  const requestPayload = useMemo(() => {
    const optionDefinition = splitFieldsOptions.find((option) => option.name === splitField);
    let runtimeMappings = {};
    if (optionDefinition?.isRuntimeField) {
      runtimeMappings = {
        runtime_mappings: { [optionDefinition.name]: optionDefinition.runtimeField },
      };
    }
    const projectRouting = cps?.cpsManager?.getDefaultProjectRouting();
    return {
      params: {
        index: dataView.getIndexPattern(),
        size: 0,
        query,
        aggregations: {
          fieldCount: {
            cardinality: {
              field: splitField,
            },
          },
        },
        ...runtimeMappings,
        ...(projectRouting ? { project_routing: projectRouting } : {}),
      },
    };
  }, [splitFieldsOptions, cps?.cpsManager, dataView, query, splitField]);

  const { runRequest: getSplitFieldCardinality, cancelRequest } = useCancellableSearch(data);

  useEffect(
    function performCardinalityCheck() {
      setCardinality(null);
      if (splitField === undefined) {
        return;
      }

      cancelRequest();

      getSplitFieldCardinality<
        typeof requestPayload,
        {
          rawResponse: SearchResponseBody<
            unknown,
            { fieldCount: AggregationsCardinalityAggregate }
          >;
        }
      >(requestPayload).then((response) => {
        if (response?.rawResponse.aggregations) {
          setCardinality(response.rawResponse.aggregations.fieldCount.value);
        }
      });
    },
    [getSplitFieldCardinality, requestPayload, cancelRequest, splitField]
  );

  return prevSplitField !== splitField ? null : cardinality;
}
