/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import type { HttpStart } from '@kbn/core-http-browser';
import { BASE_RAC_ALERTS_API_PATH } from '@kbn/alerts-ui-shared/src/common/constants';
import { AlertsQueryContext } from '@kbn/alerts-ui-shared/src/common/contexts/alerts_query_context';
import { queryKeys } from '../constants';

interface AlertsIndexFieldsResponse {
  fields: Array<{ name: string }>;
}

// Must be a stable reference: react-query re-runs an inline `select` on every render, and a new Set
// each time would change the columns' memo dependencies and loop the table's updates.
const selectFieldNames = ({ fields }: AlertsIndexFieldsResponse): ReadonlySet<string> =>
  new Set(fields.map(({ name }) => name));

export interface UseAlertsIndexFieldNamesParams {
  http: HttpStart;
  ruleTypeIds: string[];
  enabled: boolean;
}

/**
 * Names of the fields mapped in the alerts indices for the given rule types. Used to tell
 * data view fields that the alerts indices don't map (and so can't be sorted on) from the rest.
 */
export const useAlertsIndexFieldNames = ({
  http,
  ruleTypeIds,
  enabled,
}: UseAlertsIndexFieldNamesParams) =>
  useQuery({
    queryKey: queryKeys.alertsIndexFields(ruleTypeIds),
    queryFn: ({ signal }) =>
      http.get<AlertsIndexFieldsResponse>(`${BASE_RAC_ALERTS_API_PATH}/fields`, {
        // Mapped fields without values yet (e.g. assignees) are still sortable
        query: { rule_type_ids: ruleTypeIds, include_empty_fields: true },
        signal,
      }),
    select: selectFieldNames,
    context: AlertsQueryContext,
    staleTime: 60 * 1000,
    refetchOnWindowFocus: false,
    enabled: enabled && ruleTypeIds.length > 0,
  });
