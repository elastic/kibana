/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import { mobileRequestEnvironmentSource } from '../../../common/mobile/network';
import type { MobileRequestEnvironmentsResponse } from '../../../common/types/network';
import { runEsql, timeFilter } from '../../lib/esql';
import { withEnvironmentCounts } from '../../lib/mobile/queries';
import { toEnvironments, type EnvironmentRow } from '../../lib/mobile/rows';

export interface GetMobileRequestEnvironmentsParams {
  esClient: TracedElasticsearchClient;
  /** The traces sources, the space's remote clusters' included, e.g. `toSources(indices.traces)`. */
  indices: readonly string[];
  serviceName: string;
  start: number;
  end: number;
}

/**
 * The environments of the Network tab's picker: every environment of the range's request spans,
 * whatever the filters and KQL query, as the picker lists them on the other tabs.
 */
export const getMobileRequestEnvironments = async ({
  esClient,
  indices,
  serviceName,
  start,
  end,
}: GetMobileRequestEnvironmentsParams): Promise<MobileRequestEnvironmentsResponse> => {
  const rows = await runEsql<EnvironmentRow>(
    esClient,
    'get_mobile_request_environments',
    withEnvironmentCounts(mobileRequestEnvironmentSource(serviceName, { indices })),
    timeFilter(start, end, undefined)
  );
  return { environments: toEnvironments(rows) };
};
