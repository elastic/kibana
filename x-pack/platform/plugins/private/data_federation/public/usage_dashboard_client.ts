/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lastValueFrom } from 'rxjs';
import type { HttpStart } from '@kbn/core/public';
import { ESQL_SEARCH_STRATEGY } from '@kbn/data-plugin/common';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import type { ESQLSearchParams, ESQLSearchResponse } from '@kbn/es-types';
import type { IKibanaSearchRequest, IKibanaSearchResponse } from '@kbn/search-types';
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

  /**
   * Returns whether the query log holds at least one document, as seen by the current user. Rejects
   * when the query fails, for instance because the data stream does not exist yet.
   */
  public async hasQueryLogData(): Promise<boolean> {
    const { rawResponse } = await lastValueFrom(
      this.data.search.search<
        IKibanaSearchRequest<ESQLSearchParams>,
        IKibanaSearchResponse<ESQLSearchResponse>
      >(
        { params: { query: `FROM ${QUERY_LOG_DATA_STREAM} | LIMIT 1` } },
        { strategy: ESQL_SEARCH_STRATEGY }
      )
    );
    return rawResponse.values.length > 0;
  }
}
