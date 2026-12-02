/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  DASHBOARD_PANELS_UNSAVED_ID,
  createDashboardBackupService,
} from './dashboard_backup_service';

describe('dashboard backup service clearState', () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  test('reports the cleared dashboard to the onStateCleared callback', async () => {
    const onStateCleared = jest.fn();
    const service = await createDashboardBackupService(undefined, onStateCleared);

    service.clearState('dashboard-id');

    expect(onStateCleared).toHaveBeenCalledTimes(1);
    expect(onStateCleared).toHaveBeenCalledWith('dashboard-id');
  });

  test('reports the unsaved draft when no id is given', async () => {
    const onStateCleared = jest.fn();
    const service = await createDashboardBackupService(undefined, onStateCleared);

    service.clearState();

    expect(onStateCleared).toHaveBeenCalledWith(DASHBOARD_PANELS_UNSAVED_ID);
  });

  test('still clears the stored state, with or without a callback', async () => {
    const withCallback = await createDashboardBackupService(undefined, jest.fn());
    const withoutCallback = await createDashboardBackupService();

    for (const service of [withCallback, withoutCallback]) {
      service.setState('dashboard-id', { viewMode: 'edit', title: 'Edited' });
      expect(service.getState('dashboard-id')).toBeDefined();

      service.clearState('dashboard-id');
      expect(service.getState('dashboard-id')).toBeUndefined();
    }
  });
});
