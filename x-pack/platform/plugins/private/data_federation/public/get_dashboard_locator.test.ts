/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Capabilities } from '@kbn/core/public';
import type { SharePluginStart } from '@kbn/share-plugin/public';
import { DASHBOARD_APP_LOCATOR } from '@kbn/deeplinks-analytics';
import { getDashboardLocator } from './get_dashboard_locator';

const createShare = () => {
  const locator = { id: DASHBOARD_APP_LOCATOR };
  const get = jest.fn().mockReturnValue(locator);
  const share = { url: { locators: { get } } } as unknown as SharePluginStart;
  return { share, get, locator };
};

const caps = (dashboard_v2?: { show: boolean }) => ({ dashboard_v2 }) as unknown as Capabilities;

describe('getDashboardLocator', () => {
  it('returns the dashboard locator when the user can view dashboards', () => {
    const { share, get, locator } = createShare();

    expect(getDashboardLocator(caps({ show: true }), share)).toBe(locator);
    expect(get).toHaveBeenCalledWith(DASHBOARD_APP_LOCATOR);
  });

  it('returns undefined when dashboards are not visible to the user', () => {
    const { share, get } = createShare();

    expect(getDashboardLocator(caps({ show: false }), share)).toBeUndefined();
    expect(getDashboardLocator(caps(), share)).toBeUndefined();
    expect(get).not.toHaveBeenCalled();
  });

  it('returns undefined when the share plugin is unavailable', () => {
    expect(getDashboardLocator(caps({ show: true }))).toBeUndefined();
  });
});
