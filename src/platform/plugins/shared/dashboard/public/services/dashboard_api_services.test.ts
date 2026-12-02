/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { DASHBOARD_PANELS_UNSAVED_ID } from './dashboard_backup_service';
import { dataService } from './kibana_services';

jest.mock('./kibana_services', () => ({
  spacesService: undefined,
  dataService: { replayCache: { delete: jest.fn() } },
}));

// The dashboard jest setup mocks this module, so load the real one.
const { getDashboardBackupService, initializeDashboardApiServices } = jest.requireActual<
  typeof import('./dashboard_api_services')
>('./dashboard_api_services');

describe('dashboard API services', () => {
  beforeEach(() => {
    jest.mocked(dataService.replayCache.delete).mockClear();
  });

  test('clearing a dashboard backup drops its cached search session', async () => {
    await initializeDashboardApiServices();

    getDashboardBackupService().clearState('dashboard-id');

    expect(dataService.replayCache.delete).toHaveBeenCalledTimes(1);
    expect(dataService.replayCache.delete).toHaveBeenCalledWith('dashboard:dashboard-id');
  });

  test('clearing the unsaved draft drops the draft session', async () => {
    await initializeDashboardApiServices();

    getDashboardBackupService().clearState();

    expect(dataService.replayCache.delete).toHaveBeenCalledWith(
      `dashboard:${DASHBOARD_PANELS_UNSAVED_ID}`
    );
  });
});
