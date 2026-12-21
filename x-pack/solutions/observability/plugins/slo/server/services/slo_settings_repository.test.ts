/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { DEFAULT_STALE_SLO_THRESHOLD_HOURS } from '../../common/constants';
import type { StoredSLOSettings } from '../domain/models';
import { toSloSettings } from './slo_settings_repository';

const createStoredSettings = (overrides: Partial<StoredSLOSettings> = {}): StoredSLOSettings => ({
  useAllRemoteClusters: false,
  selectedRemoteClusters: ['remote-1'],
  staleThresholdInHours: 24,
  staleInstancesCleanupEnabled: true,
  ...overrides,
});

describe('toSloSettings', () => {
  it('decodes the stored settings', () => {
    expect(toSloSettings(createStoredSettings())).toEqual({
      useAllRemoteClusters: false,
      selectedRemoteClusters: ['remote-1'],
      staleThresholdInHours: 24,
      staleInstancesCleanupEnabled: true,
    });
  });

  it('defaults a missing stale threshold', () => {
    expect(
      toSloSettings(createStoredSettings({ staleThresholdInHours: undefined }))
        .staleThresholdInHours
    ).toBe(DEFAULT_STALE_SLO_THRESHOLD_HOURS);
  });

  it('defaults a non-numeric stale threshold', () => {
    const corrupted: StoredSLOSettings = JSON.parse(
      '{"useAllRemoteClusters":false,"selectedRemoteClusters":[],"staleThresholdInHours":"invalid","staleInstancesCleanupEnabled":true}'
    );

    expect(toSloSettings(corrupted).staleThresholdInHours).toBe(DEFAULT_STALE_SLO_THRESHOLD_HOURS);
  });

  it('disables the stale instances cleanup unless it is explicitly enabled', () => {
    expect(
      toSloSettings(createStoredSettings({ staleInstancesCleanupEnabled: undefined }))
        .staleInstancesCleanupEnabled
    ).toBe(false);
  });
});
