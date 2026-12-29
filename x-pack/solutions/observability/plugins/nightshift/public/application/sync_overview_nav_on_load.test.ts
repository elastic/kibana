/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import {
  hideOverviewNavItem,
  restoreOverviewNavItem,
} from '../data/overview_nav/overview_nav_item';
import type { NightshiftStartDependencies } from '../types';
import { syncOverviewNavOnLoad } from './sync_overview_nav_on_load';

jest.mock('../data/overview_nav/overview_nav_item', () => ({
  hideOverviewNavItem: jest.fn().mockResolvedValue(undefined),
  restoreOverviewNavItem: jest.fn().mockResolvedValue(undefined),
}));

const hideMock = hideOverviewNavItem as jest.Mock;
const restoreMock = restoreOverviewNavItem as jest.Mock;

describe('syncOverviewNavOnLoad', () => {
  beforeEach(() => {
    hideMock.mockClear();
    restoreMock.mockClear();
  });

  it.each([
    ['hides Overview where Nightshift is set up', true, true, true, 'hide'],
    ['puts Overview back where Nightshift is not set up', true, true, false, 'restore'],
    ['puts Overview back where Nightshift is unavailable', false, true, true, 'restore'],
    ['puts Overview back where the setting is not registered', true, false, false, 'restore'],
  ])('%s', async (_label, isNightshiftAvailable, isDeclared, isSetUp, expected) => {
    const coreStart = coreMock.createStart();
    coreStart.uiSettings.isDeclared.mockReturnValue(isDeclared);
    coreStart.uiSettings.get.mockReturnValue(isSetUp);

    await syncOverviewNavOnLoad({
      coreStart,
      pluginsStart: {} as NightshiftStartDependencies,
      isServerless: true,
      isNightshiftAvailable,
    });

    expect(hideMock).toHaveBeenCalledTimes(expected === 'hide' ? 1 : 0);
    expect(restoreMock).toHaveBeenCalledTimes(expected === 'restore' ? 1 : 0);
  });
});
