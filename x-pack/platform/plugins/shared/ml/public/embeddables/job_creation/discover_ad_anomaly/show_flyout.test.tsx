/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FC } from 'react';
import React from 'react';
import { render } from '@testing-library/react';
import type { CoreStart } from '@kbn/core/public';
import type { SharePluginStart } from '@kbn/share-plugin/public';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import type { DashboardStart } from '@kbn/dashboard-plugin/public';
import type { MlStartDependencies } from '../../../plugin';
import type { FlyoutComponentProps } from '../common/create_flyout';
import type { CreatePushFlyoutParams } from '../common/create_push_flyout';
import type { AnomalyFlyoutCache } from './anomaly_flyout_cache';
import { useAnomalyFlyoutCache } from './anomaly_flyout_cache';
import { showDiscoverADAnomalyFlyout } from './show_flyout';

// Each flyout opened, with a function which closes it, as the overlay service would
const mockFlyouts: Array<{ FlyoutComponent: FC<FlyoutComponentProps>; close: () => void }> = [];
jest.mock('../common/create_push_flyout', () => ({
  createPushFlyout: ({ FlyoutComponent }: CreatePushFlyoutParams) =>
    new Promise<void>((resolve) => mockFlyouts.push({ FlyoutComponent, close: resolve })),
}));

// The cache each flyout shows its anomaly with
let mockShownCache: AnomalyFlyoutCache | undefined;
jest.mock('./flyout', () => ({
  DiscoverADAnomalyFlyout: () => {
    mockShownCache = useAnomalyFlyoutCache();
    return null;
  },
}));

const show = (timestamp: number) =>
  showDiscoverADAnomalyFlyout(
    {} as CoreStart,
    {} as SharePluginStart,
    {} as DataPublicPluginStart,
    {} as DashboardStart,
    {} as MlStartDependencies,
    { jobId: 'my-job', timestamp, endTimestamp: timestamp + 1000, score: 80 }
  );

const cacheOfFlyout = (index: number): AnomalyFlyoutCache | undefined => {
  const { FlyoutComponent } = mockFlyouts[index];
  const { unmount } = render(<FlyoutComponent onClose={() => {}} />);
  unmount();
  return mockShownCache;
};

describe('showDiscoverADAnomalyFlyout', () => {
  beforeEach(() => {
    mockFlyouts.length = 0;
    mockShownCache = undefined;
  });

  it('keeps what was loaded while the flyout of one anomaly replaces another', async () => {
    const first = show(1000);
    const second = show(2000);
    // The overlay service closes the flyout which the new one replaces
    mockFlyouts[0].close();
    await first;

    expect(cacheOfFlyout(0)).toBeDefined();
    expect(cacheOfFlyout(1)).toBe(cacheOfFlyout(0));

    mockFlyouts[1].close();
    await second;
  });

  it('drops what was loaded once the flyout is closed', async () => {
    const first = show(1000);
    mockFlyouts[0].close();
    await first;

    const next = show(2000);

    expect(cacheOfFlyout(1)).not.toBe(cacheOfFlyout(0));

    mockFlyouts[1].close();
    await next;
  });
});
