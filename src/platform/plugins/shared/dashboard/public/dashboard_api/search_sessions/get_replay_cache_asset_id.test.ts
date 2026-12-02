/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { DASHBOARD_PANELS_UNSAVED_ID } from '../../services/dashboard_backup_service';
import { getReplayCacheAssetId } from './get_replay_cache_asset_id';

describe('getReplayCacheAssetId', () => {
  test('identifies a saved dashboard by its id', () => {
    expect(getReplayCacheAssetId('dashboard-id')).toBe('dashboard:dashboard-id');
  });

  test('identifies the unsaved draft when there is no id', () => {
    expect(getReplayCacheAssetId()).toBe(`dashboard:${DASHBOARD_PANELS_UNSAVED_ID}`);
    expect(getReplayCacheAssetId(undefined)).toBe(getReplayCacheAssetId());
  });
});
