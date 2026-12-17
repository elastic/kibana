/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const DASHBOARDS = i18n.translate('xpack.cases.caseView.dashboard.displayName', {
  defaultMessage: 'Dashboards',
});

export const ADDED_DASHBOARD = i18n.translate('xpack.cases.caseView.dashboard.addedDashboard', {
  defaultMessage: 'added dashboard',
});

export const DASHBOARDS_COUNT = (count: number) =>
  i18n.translate('xpack.cases.caseView.dashboard.dashboardsCount', {
    defaultMessage: '{count, plural, one {# dashboard} other {# dashboards}}',
    values: { count },
  });

export const NO_DASHBOARD_PRIVILEGES_TITLE = i18n.translate(
  'xpack.cases.caseView.dashboard.noDashboardPrivilegesTitle',
  {
    defaultMessage: "Can't show dashboard",
  }
);

export const NO_DASHBOARD_PRIVILEGES_TEXT = i18n.translate(
  'xpack.cases.caseView.dashboard.noDashboardPrivilegesText',
  {
    defaultMessage:
      "You don't have permission to view dashboards. Contact your administrator for access.",
  }
);

export const REMOVED_DASHBOARD = i18n.translate('xpack.cases.caseView.dashboard.removedDashboard', {
  defaultMessage: 'removed dashboard',
});
