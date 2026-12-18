/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';

import { openLazyFlyout } from '@kbn/presentation-util';
import { coreServices } from '../../services/kibana_services';

/** Opens Export → JSON's file list for the dashboards selected on the listing. */
export const openExportReferencedObjectsFlyout = ({
  dashboardIds,
  returnFocus,
}: {
  dashboardIds: string[];
  returnFocus?: () => void;
}) => {
  openLazyFlyout({
    core: coreServices,
    returnFocus,
    loadContent: async ({ closeFlyout, ariaLabelledBy }) => {
      const [{ DashboardExportJsonFlyout }, { getExportJsonServices }] = await Promise.all([
        import('../../dashboard_app/top_nav/share/export_json/flyout/dashboard_export_json_flyout'),
        import('../../dashboard_app/top_nav/share/export_referenced_objects/export_referenced_objects_api'),
      ]);
      return (
        <DashboardExportJsonFlyout
          {...getExportJsonServices()}
          // A bulk export's Export file is export.json, even for one dashboard.
          title="export"
          dashboardIds={dashboardIds}
          hasUnsavedChanges={false}
          closeFlyout={closeFlyout}
          titleId={ariaLabelledBy}
        />
      );
    },
    flyoutProps: {
      'data-test-subj': 'dashboardListingExportJsonFlyout',
      type: 'overlay',
      size: 'l',
    },
  });
};
