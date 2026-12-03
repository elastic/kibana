/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RootNodePanelOpenerDefinition } from '@kbn/core-chrome-browser';
import { SecurityPageName, SecurityGroupName } from '../constants';
import { SecurityLinkGroup } from '../link_groups';
import { securityLink } from '../links';
import { i18nStrings } from '../i18n_strings';

export const createAlertDetectionsNavigationTree = (): RootNodePanelOpenerDefinition => ({
  id: SecurityGroupName.alertDetections,
  title: SecurityLinkGroup[SecurityGroupName.alertDetections].title,
  icon: 'warning',
  renderAs: 'panelOpener',
  children: [
    {
      title: i18nStrings.alertDetections.views.title,
      breadcrumbStatus: 'hidden',
      children: [
        {
          id: SecurityPageName.attacks,
          link: securityLink(SecurityPageName.attacks),
        },
        {
          id: SecurityPageName.alerts,
          link: securityLink(SecurityPageName.alerts),
        },
      ],
    },
    {
      title: i18nStrings.alertDetections.sandbox.title,
      breadcrumbStatus: 'hidden',
      children: [
        {
          id: SecurityPageName.detonate,
          link: securityLink(SecurityPageName.detonate),
        },
      ],
    },
  ],
});
