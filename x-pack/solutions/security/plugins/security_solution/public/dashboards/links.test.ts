/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SecurityPageName } from '../../common/constants';
import type { LinkItem } from '../common/links/types';
import { dashboardsLinks, launchpadDataQualityLink, nativeDashboardsLinks } from './links';

const flatten = (link: LinkItem): LinkItem[] => [link, ...(link.links ?? []).flatMap(flatten)];

describe('nativeDashboardsLinks', () => {
  it('keeps the Dashboards section and its views registered, with the same paths', () => {
    expect(nativeDashboardsLinks.id).toBe(SecurityPageName.dashboards);
    expect(nativeDashboardsLinks.path).toBe(dashboardsLinks.path);
    expect(nativeDashboardsLinks.links?.map(({ id }) => id)).toEqual([
      SecurityPageName.overview,
      SecurityPageName.detectionAndResponse,
      SecurityPageName.kubernetes,
      SecurityPageName.cloudSecurityPostureDashboard,
      SecurityPageName.cloudSecurityPostureVulnerabilityDashboard,
    ]);
  });

  it('hides every link from the navigation and global search', () => {
    flatten(nativeDashboardsLinks).forEach((link) => {
      expect(link.sideNavDisabled).toBe(true);
      expect(link.globalSearchDisabled).toBe(true);
      expect(link.globalNavPosition).toBeUndefined();
    });
  });
});

describe('launchpadDataQualityLink', () => {
  it('is the Data Quality page with the capabilities of the Dashboards section', () => {
    expect(launchpadDataQualityLink.id).toBe(SecurityPageName.dataQuality);
    expect(launchpadDataQualityLink.capabilities).toEqual(dashboardsLinks.capabilities);
    expect(launchpadDataQualityLink.sideNavDisabled).toBeUndefined();
  });
});
