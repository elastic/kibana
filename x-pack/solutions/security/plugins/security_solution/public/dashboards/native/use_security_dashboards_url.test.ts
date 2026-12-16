/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { useGetLinkProps } from '@kbn/security-solution-navigation/links';

import { useGetSecuritySolutionLinkProps } from '../../common/components/links';
import { useIsExperimentalFeatureEnabled } from '../../common/hooks/use_experimental_features';
import { useKibana } from '../../common/lib/kibana';
import { getNativeDashboardPath, useSecurityDashboardsUrl } from './use_security_dashboards_url';

jest.mock('@kbn/security-solution-navigation/links', () => ({ useGetLinkProps: jest.fn() }));
jest.mock('../../common/components/links', () => ({ useGetSecuritySolutionLinkProps: jest.fn() }));
jest.mock('../../common/hooks/use_experimental_features', () => ({
  useIsExperimentalFeatureEnabled: jest.fn(),
}));
jest.mock('../../common/lib/kibana', () => ({ useKibana: jest.fn() }));

const navigateToUrl = jest.fn();

const setup = (nativeDashboardsEnabled: boolean) => {
  (useIsExperimentalFeatureEnabled as jest.Mock).mockReturnValue(nativeDashboardsEnabled);
  (useKibana as jest.Mock).mockReturnValue({ services: { application: { navigateToUrl } } });
  (useGetLinkProps as jest.Mock).mockReturnValue(
    ({ app, path }: { app: string; path: string }) => ({
      href: `/app/${app}${path}`,
      onClick: jest.fn(),
    })
  );
  (useGetSecuritySolutionLinkProps as jest.Mock).mockReturnValue(
    ({ deepLinkId, path }: { deepLinkId: string; path?: string }) => ({
      href: `/app/security/${deepLinkId}${path ? `/${path}` : ''}?timerange=x`,
      onClick: jest.fn(),
    })
  );
  return renderHook(() => useSecurityDashboardsUrl()).result.current;
};

describe('getNativeDashboardPath', () => {
  it('returns the native Dashboards app paths', () => {
    expect(getNativeDashboardPath({ page: 'list' })).toBe('#/list');
    expect(getNativeDashboardPath({ page: 'create' })).toBe('#/create');
    expect(getNativeDashboardPath({ page: 'view', dashboardId: 'a b' })).toBe('#/view/a%20b');
  });
});

describe('useSecurityDashboardsUrl', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('builds native Dashboards app URLs while the flag is on', () => {
    const { isNativeDashboardsEnabled, getDashboardsUrl } = setup(true);

    expect(isNativeDashboardsEnabled).toBe(true);
    expect(useIsExperimentalFeatureEnabled).toHaveBeenCalledWith('nativeDashboardsEnabled');
    expect(getDashboardsUrl({ page: 'list' })).toBe('/app/dashboards#/list');
    expect(getDashboardsUrl({ page: 'create' })).toBe('/app/dashboards#/create');
    expect(getDashboardsUrl({ page: 'view', dashboardId: 'my-id' })).toBe(
      '/app/dashboards#/view/my-id'
    );
  });

  it('builds Security dashboards URLs while the flag is off', () => {
    const { isNativeDashboardsEnabled, getDashboardsUrl } = setup(false);

    expect(isNativeDashboardsEnabled).toBe(false);
    expect(getDashboardsUrl({ page: 'list' })).toBe('/app/security/dashboards?timerange=x');
    expect(getDashboardsUrl({ page: 'create' })).toBe(
      '/app/security/dashboards/create?timerange=x'
    );
    expect(getDashboardsUrl({ page: 'view', dashboardId: 'my-id' })).toBe(
      '/app/security/dashboards/my-id?timerange=x'
    );
  });

  it('navigates to the URL of the target', () => {
    const { navigateToDashboards } = setup(true);

    navigateToDashboards({ page: 'view', dashboardId: 'my-id' });

    expect(navigateToUrl).toHaveBeenCalledWith('/app/dashboards#/view/my-id');
  });
});
