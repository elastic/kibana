/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo, useRef } from 'react';
import { useAbortableAsync } from '@kbn/react-hooks';
import { MAX_DETAILS_ENTITIES } from '@kbn/entity-inventory-plugin/common';
import type {
  InventoryRow,
  ListResponse,
  MetricSeriesByEntityId,
} from '@kbn/entity-inventory-plugin/common';
import { useKibana } from '../../hooks/use_kibana';
import { SPARKLINES_LOAD_ERROR_TOAST_TITLE } from '../translations';
import { useEntityInventorySearch } from '../context/search_context';
import { getEntityId, getEntityIdField } from '../utils/get_entity_id';
import { getFirstScalar } from '../utils/get_first_scalar';
import type { SourceProblem } from '../utils/list_source_problems';
import { listDetailsSourceProblems } from '../utils/list_source_problems';
import { toAbsoluteTimeRange } from '../utils/to_absolute_time_range';
import type { FetchResult } from '../utils/to_fetch_result';
import { FETCH_OPTIONS, toFetchResult } from '../utils/to_fetch_result';

/** The metric series by entity id of the visible rows and the source problems of their `_details` response, `{}` and `[]` before the first response, when nothing was requested and after a failure. */
export interface EntitySparklinesResult extends FetchResult<MetricSeriesByEntityId> {
  sourceProblems: SourceProblem[];
}

interface EntitySparklines {
  timeseries: MetricSeriesByEntityId;
  sourceProblems: SourceProblem[];
}

const NO_SPARKLINES: EntitySparklines = { timeseries: {}, sourceProblems: [] };

/** Requests the metric series of the first `MAX_DETAILS_ENTITIES` visible rows with an entity id over the selected range, once the list has loaded. */
export const useEntitySparklines = ({
  entityType,
  list,
  visibleRows,
  isListLoading,
}: {
  entityType: string;
  list: ListResponse;
  visibleRows: readonly InventoryRow[];
  /** True while the list reloads: no request is made and `loading` is true until it turns false. */
  isListLoading: boolean;
}): EntitySparklinesResult => {
  const {
    services: { inventoryApi, notifications },
  } = useKibana();
  const { dateRange } = useEntityInventorySearch();
  // Read at request time, so a range change requests nothing until the new list's rows arrive.
  const latestDateRange = useRef(dateRange);
  latestDateRange.current = dateRange;
  const { columns } = list;

  const entities = useMemo(() => {
    const idField = getEntityIdField(columns);
    if (!idField || !columns.some(({ kind }) => kind === 'metric')) {
      return [];
    }
    const identityFields = columns
      .filter(({ kind }) => kind === 'identity')
      .map(({ name }) => name);

    return visibleRows
      .filter((row) => getEntityId(row, idField) !== undefined)
      .slice(0, MAX_DETAILS_ENTITIES)
      .map((row) =>
        Object.fromEntries(identityFields.map((field) => [field, getFirstScalar(row[field])]))
      );
  }, [columns, visibleRows]);

  const state = useAbortableAsync<EntitySparklines>(
    async ({ signal }) => {
      if (isListLoading) {
        return NO_SPARKLINES;
      }
      const range = toAbsoluteTimeRange(latestDateRange.current);
      if (entities.length === 0 || !range) {
        return NO_SPARKLINES;
      }
      try {
        const { timeseries, probes, queries } = await inventoryApi.getEntityDetails(
          entityType,
          { ...range, entities },
          { signal }
        );
        return { timeseries, sourceProblems: listDetailsSourceProblems({ probes, queries }) };
      } catch (error) {
        if (signal.aborted) {
          return NO_SPARKLINES;
        }
        throw error;
      }
    },
    [inventoryApi, entityType, entities, isListLoading],
    {
      ...FETCH_OPTIONS,
      onError: (error) =>
        notifications.toasts.addError(error, { title: SPARKLINES_LOAD_ERROR_TOAST_TITLE }),
    }
  );

  const { data, loading, error, refresh } = toFetchResult(state, NO_SPARKLINES);
  return {
    data: data.timeseries,
    sourceProblems: data.sourceProblems,
    loading: loading || isListLoading,
    error,
    refresh,
  };
};
