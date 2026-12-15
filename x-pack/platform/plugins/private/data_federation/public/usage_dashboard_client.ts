/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lastValueFrom } from 'rxjs';
import type { HttpStart } from '@kbn/core/public';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import { QUERY_LOG_DATA_STREAM, USAGE_DASHBOARD_ROUTE_PATH } from '../common';

interface InstallUsageDashboardResponse {
  id: string;
}

export class UsageDashboardClient {
  constructor(
    private readonly http: HttpStart,
    private readonly data: DataPublicPluginStart
  ) {}

  /** Asks the server to install the usage dashboard if it is missing and returns its id. */
  public async ensureExists(): Promise<string> {
    const { id } = await this.http.post<InstallUsageDashboardResponse>(USAGE_DASHBOARD_ROUTE_PATH);
    return id;
  }

  /** Returns whether the query log holds at least one document, as seen by the current user. */
  public async hasQueryLogData(): Promise<boolean> {
    const { rawResponse } = await lastValueFrom(
      this.data.search.search({
        params: {
          index: QUERY_LOG_DATA_STREAM,
          size: 1,
          terminate_after: 1,
          track_total_hits: false,
          _source: false,
          // A missing data stream simply means there is no data yet.
          ignore_unavailable: true,
          allow_no_indices: true,
        },
      })
    );
    return (rawResponse.hits?.hits.length ?? 0) > 0;
  }
}
