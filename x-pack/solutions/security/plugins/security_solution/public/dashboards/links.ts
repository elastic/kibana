/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { i18n } from '@kbn/i18n';
import { SECURITY_UI_SHOW_PRIVILEGE } from '@kbn/security-solution-features/constants';
import { DASHBOARDS_PATH, SecurityPageName, SECURITY_FEATURE_ID } from '../../common/constants';
import { DASHBOARDS } from '../app/translations';
import type { LinkItem } from '../common/links/types';
import { links as kubernetesLinks } from '../kubernetes/links';
import { cspDashboardLink, vulnerabilityDashboardLink } from '../cloud_security_posture/links';
import {
  ecsDataQualityDashboardLinks,
  detectionResponseLinks,
  overviewLinks,
} from '../overview/links';
import { IconDashboards } from '../common/icons/dashboards';

const subLinks: LinkItem[] = [
  overviewLinks,
  detectionResponseLinks,
  kubernetesLinks,
  cspDashboardLink,
  vulnerabilityDashboardLink,
  ecsDataQualityDashboardLinks,
].map((link) => ({ ...link, sideNavIcon: IconDashboards }));

export const dashboardsLinks: LinkItem = {
  id: SecurityPageName.dashboards,
  title: DASHBOARDS,
  path: DASHBOARDS_PATH,
  globalNavPosition: 1,
  capabilities: [[SECURITY_UI_SHOW_PRIVILEGE, `${SECURITY_FEATURE_ID}.detections`]],
  globalSearchKeywords: [
    i18n.translate('xpack.securitySolution.appLinks.dashboards', {
      defaultMessage: 'Dashboards',
    }),
  ],
  links: subLinks,
  skipUrlState: false,
};

const hideLink = (link: LinkItem): LinkItem => ({
  ...link,
  sideNavDisabled: true,
  globalSearchDisabled: true,
  globalNavPosition: undefined,
  ...(link.links ? { links: link.links.map(hideLink) } : {}),
});

/**
 * The Dashboards section while Security uses the native Dashboards app. It stays registered but
 * hidden from every navigation and from global search, so `SecurityRoutePageWrapper` still lets
 * its routes, and those of the retired Security Views, render their redirects.
 */
export const nativeDashboardsLinks: LinkItem = hideLink({
  ...dashboardsLinks,
  links: subLinks.filter(({ id }) => id !== SecurityPageName.dataQuality),
});

/**
 * Data Quality, which moves out of the Dashboards section to the Launchpad while Security uses
 * the native Dashboards app. It keeps the capabilities of the Dashboards section, so it stays
 * unavailable in the tiers without detections.
 */
export const launchpadDataQualityLink: LinkItem = {
  ...ecsDataQualityDashboardLinks,
  capabilities: dashboardsLinks.capabilities,
};
