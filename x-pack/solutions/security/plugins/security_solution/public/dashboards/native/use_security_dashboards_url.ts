/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MouseEventHandler } from 'react';
import { useCallback, useMemo } from 'react';
import { DASHBOARD_APP_ID } from '@kbn/deeplinks-analytics';
import type { LinkProps } from '@kbn/security-solution-navigation/links';
import { useGetLinkProps } from '@kbn/security-solution-navigation/links';

import { SecurityPageName } from '../../../common/constants';
import { useGetSecuritySolutionLinkProps } from '../../common/components/links';
import { useIsExperimentalFeatureEnabled } from '../../common/hooks/use_experimental_features';
import { useKibana } from '../../common/lib/kibana';

/** A page of the dashboards app: the list, a new dashboard, or an existing one. */
export type DashboardTarget =
  | { page: 'list' }
  | { page: 'create' }
  | { page: 'view'; dashboardId: string };

/** Path of a dashboards app page, relative to the native Dashboards app. */
export const getNativeDashboardPath = (target: DashboardTarget): string => {
  switch (target.page) {
    case 'list':
      return '#/list';
    case 'create':
      return '#/create';
    case 'view':
      return `#/view/${encodeURIComponent(target.dashboardId)}`;
  }
};

const getLegacyDashboardPath = (target: DashboardTarget): string | undefined => {
  switch (target.page) {
    case 'list':
      return undefined;
    case 'create':
      return 'create';
    case 'view':
      return target.dashboardId;
  }
};

/** Whether Security uses the native Kibana Dashboards app instead of its own Dashboards pages. */
export const useIsNativeDashboardsEnabled = (): boolean =>
  useIsExperimentalFeatureEnabled('nativeDashboardsEnabled');

export interface SecurityDashboardsUrl {
  isNativeDashboardsEnabled: boolean;
  /** Returns the URL of a dashboards page, in the app that currently hosts Security dashboards. */
  getDashboardsUrl: (target: DashboardTarget) => string;
  /**
   * Returns the `href` and `onClick` props of a link to a dashboards page, in the app that
   * currently hosts Security dashboards. `onClick` runs before the navigation.
   */
  getDashboardsLinkProps: (target: DashboardTarget, onClick?: MouseEventHandler) => LinkProps;
  /** Opens a dashboards page, in the app that currently hosts Security dashboards. */
  navigateToDashboards: (target: DashboardTarget) => void;
}

/**
 * The single place that builds links to dashboards from Security. While `nativeDashboardsEnabled`
 * is on, links open the native Kibana Dashboards app; otherwise they open Security's own
 * Dashboards pages.
 */
export const useSecurityDashboardsUrl = (): SecurityDashboardsUrl => {
  const isNativeDashboardsEnabled = useIsNativeDashboardsEnabled();
  const getSecuritySolutionLinkProps = useGetSecuritySolutionLinkProps();
  const getLinkProps = useGetLinkProps();
  const { application } = useKibana().services;

  const getDashboardsLinkProps = useCallback(
    (target: DashboardTarget, onClick?: MouseEventHandler): LinkProps =>
      isNativeDashboardsEnabled
        ? getLinkProps({ app: DASHBOARD_APP_ID, path: getNativeDashboardPath(target), onClick })
        : getSecuritySolutionLinkProps({
            deepLinkId: SecurityPageName.dashboards,
            path: getLegacyDashboardPath(target),
            onClick,
          }),
    [getLinkProps, getSecuritySolutionLinkProps, isNativeDashboardsEnabled]
  );

  const getDashboardsUrl = useCallback(
    (target: DashboardTarget): string => getDashboardsLinkProps(target).href,
    [getDashboardsLinkProps]
  );

  const navigateToDashboards = useCallback(
    (target: DashboardTarget): void => {
      application.navigateToUrl(getDashboardsUrl(target));
    },
    [application, getDashboardsUrl]
  );

  return useMemo(
    () => ({
      isNativeDashboardsEnabled,
      getDashboardsUrl,
      getDashboardsLinkProps,
      navigateToDashboards,
    }),
    [getDashboardsLinkProps, getDashboardsUrl, isNativeDashboardsEnabled, navigateToDashboards]
  );
};
