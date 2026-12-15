/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpStart } from '@kbn/core/public';
import { USAGE_DASHBOARD_ROUTE_PATH } from '../common';

interface InstallUsageDashboardResponse {
  id: string;
}

export class UsageDashboardClient {
  constructor(private readonly http: HttpStart) {}

  /** Asks the server to install the usage dashboard if it is missing and returns its id. */
  public async ensureExists(): Promise<string> {
    const { id } = await this.http.post<InstallUsageDashboardResponse>(USAGE_DASHBOARD_ROUTE_PATH);
    return id;
  }
}
