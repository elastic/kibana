/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useRef, useCallback } from 'react';
import useLatest from 'react-use/lib/useLatest';

import type {
  AggregationsMaxAggregate,
  AggregationsMinAggregate,
  QueryDslQueryContainer,
} from '@elastic/elasticsearch/lib/api/types';
import type { HttpFetchOptions } from '@kbn/core/public';
import type { ISearchStart } from '@kbn/data-plugin/public';
import { isDefined } from '@kbn/ml-is-defined';
import moment from 'moment';
import { useStorage } from '@kbn/ml-local-storage';
import type { MappingRuntimeFields } from '@elastic/elasticsearch/lib/api/types';
import type { RequestCancellationManager } from '@kbn/ml-cancellable-search';
import { useAiopsAppContext } from '../../../hooks/use_aiops_app_context';
import { DEFAULT_MINIMUM_TIME_RANGE_OPTION, MINIMUM_TIME_RANGE } from './minimum_time_range';
import type { AiOpsKey, AiOpsStorageMapped } from '../../../types/storage';
import { AIOPS_PATTERN_ANALYSIS_MINIMUM_TIME_RANGE_PREFERENCE } from '../../../types/storage';
import type { MinimumTimeRangeOption } from '../../../../common/embeddables/pattern_analysis/types';

const fetchIndexTimeRange = async (
  search: ISearchStart,
  {
    index,
    timeField,
    query,
    runtimeMappings,
  }: {
    index: string;
    timeField: string;
    query: QueryDslQueryContainer;
    runtimeMappings?: MappingRuntimeFields;
  },
  options: { sessionId?: string; abortSignal: AbortSignal }
) => {
  const { rawResponse } = await search.dsl(
    {
      index,
      size: 0,
      query,
      runtimeMappings,
      aggs: {
        earliest: { min: { field: timeField } },
        latest: { max: { field: timeField } },
      },
    },
    options
  );
  const { earliest, latest } = (rawResponse.aggregations ?? {}) as {
    earliest?: AggregationsMinAggregate;
    latest?: AggregationsMaxAggregate;
  };
  return { start: earliest?.value, end: latest?.value };
};

export function useMinimumTimeRange(requestCancellationManager?: RequestCancellationManager) {
  const { data, searchSessionId } = useAiopsAppContext();
  const latestSearchSessionId = useLatest(searchSessionId);
  const abortController = useRef(new AbortController());

  const getMinimumTimeRange = useCallback(
    async (
      index: string,
      timeField: string,
      timeRange: { from: number; to: number },
      minimumTimeRangeOption: MinimumTimeRangeOption,
      queryIn: QueryDslQueryContainer,
      runtimeMappings: MappingRuntimeFields | undefined,
      headers?: HttpFetchOptions['headers']
    ) => {
      const minimumTimeRange = MINIMUM_TIME_RANGE[minimumTimeRangeOption];
      const minimumTimeRangeMs = moment
        .duration(minimumTimeRange.factor, minimumTimeRange.unit)
        .asMilliseconds();
      const currentMinimumTimeRange = timeRange.to - timeRange.from;

      // the time range is already wide enough
      if (currentMinimumTimeRange > minimumTimeRangeMs) {
        return { ...timeRange, useSubAgg: false };
      }

      const abortSignal = requestCancellationManager
        ? AbortSignal.any([abortController.current.signal, requestCancellationManager.signal])
        : abortController.current.signal;

      const { start, end } = await fetchIndexTimeRange(
        data.search,
        { index, timeField, query: queryIn, runtimeMappings },
        { sessionId: latestSearchSessionId.current, abortSignal }
      );

      if (!isDefined(start) || !isDefined(end)) {
        // epoch can be null if no data can be found.
        return { ...timeRange, useSubAgg: false };
      }

      // the index isn't big enough to get a wider time range
      const indexTimeRangeMs = end - start;
      if (indexTimeRangeMs < minimumTimeRangeMs) {
        return {
          from: start,
          to: end,
          useSubAgg: true,
        };
      }

      const remainder = minimumTimeRangeMs - currentMinimumTimeRange;
      const newFrom = Math.max(timeRange.from - remainder, start);
      const newTo = Math.min(newFrom + minimumTimeRangeMs, end);

      return {
        from: newFrom,
        to: newTo,
        useSubAgg: true,
      };
    },
    [data.search, latestSearchSessionId, requestCancellationManager]
  );

  const [minimumTimeRangeOption, setMinimumTimeRangeOption] = useStorage<
    AiOpsKey,
    AiOpsStorageMapped<typeof AIOPS_PATTERN_ANALYSIS_MINIMUM_TIME_RANGE_PREFERENCE>
  >(AIOPS_PATTERN_ANALYSIS_MINIMUM_TIME_RANGE_PREFERENCE, DEFAULT_MINIMUM_TIME_RANGE_OPTION);

  const cancelRequest = useCallback(() => {
    abortController.current.abort();
    abortController.current = new AbortController();
  }, []);

  return {
    getMinimumTimeRange,
    cancelRequest,
    minimumTimeRangeOption,
    setMinimumTimeRangeOption,
  };
}
