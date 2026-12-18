/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';

import type { SetAlertAssigneesResponse } from '../../../../../common/api/detection_engine/alert_assignees';

export type AlertAssigneesResponse = estypes.UpdateByQueryResponse &
  Pick<SetAlertAssigneesResponse, 'affected_count' | 'errors'>;

/**
 * Adds the count of updated alerts and the list of failed alerts to the Elasticsearch response.
 * The Elasticsearch fields stay, because the route is public and callers read them.
 */
export const buildAlertAssigneesResponse = (
  response: estypes.UpdateByQueryResponse
): AlertAssigneesResponse => ({
  ...response,
  affected_count: response.updated ?? 0,
  // `failures` can also hold a search failure of a shard, which has no `id` and no `cause`,
  // although the type does not say so. It is not a failure of one alert, and it stays in
  // `failures`.
  errors: (response.failures ?? [])
    .filter(({ id, cause }) => Boolean(id && cause))
    .map(({ id, status, cause }) => ({
      id,
      status_code: status,
      message: cause.reason ?? cause.type,
    })),
});
