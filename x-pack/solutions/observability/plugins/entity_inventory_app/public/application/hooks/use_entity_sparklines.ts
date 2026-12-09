/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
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
import { toAbsoluteTimeRange } from '../utils/to_absolute_time_range';
import type { FetchResult } from '../utils/to_fetch_result';
import { FETCH_OPTIONS, toFetchResult } from '../utils/to_fetch_result';

/** The metric series by entity id of the visible rows, `{}` before the first response and after a failure. */
export type EntitySparklinesResult = FetchResult<MetricSeriesByEntityId>;

const NO_SERIES: MetricSeriesByEntityId = {};

/** Requests the metric series of the first `MAX_DETAILS_ENTITIES` visible rows with an entity id over the selected range. */
export const useEntitySparklines = ({
  entityType,
  list,
  visibleRows,
}: {
  entityType: string;
  list: ListResponse;
  visibleRows: readonly InventoryRow[];
}): EntitySparklinesResult => {
  const {
    services: { inventoryApi, notifications },
  } = useKibana();
  const { dateRange } = useEntityInventorySearch();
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

  const state = useAbortableAsync<MetricSeriesByEntityId>(
    async ({ signal }) => {
      const range = toAbsoluteTimeRange(dateRange);
      if (entities.length === 0 || !range) {
        return NO_SERIES;
      }
      try {
        const { timeseries } = await inventoryApi.getEntityDetails(
          entityType,
          { ...range, entities },
          { signal }
        );
        return timeseries;
      } catch (error) {
        if (signal.aborted) {
          return NO_SERIES;
        }
        throw error;
      }
    },
    [inventoryApi, entityType, entities, dateRange],
    {
      ...FETCH_OPTIONS,
      onError: (error) =>
        notifications.toasts.addError(error, { title: SPARKLINES_LOAD_ERROR_TOAST_TITLE }),
    }
  );

  return toFetchResult(state, NO_SERIES);
};
