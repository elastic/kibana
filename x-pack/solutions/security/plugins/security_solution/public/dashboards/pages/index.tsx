/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import React from 'react';
import { useParams } from 'react-router-dom';
import { Routes, Route } from '@kbn/shared-ux-router';

import { DashboardView } from './details';
import { DASHBOARDS_PATH } from '../../../common/constants';
import {
  HashDashboardLinkRedirect,
  getLegacyDashboardMatchFromHash,
} from '../components/hash_dashboard_link_redirect';
import { NativeDashboardRedirect } from '../native';

const DashboardsViewContainerComponent = () => {
  return (
    <Routes>
      <Route strict path={`${DASHBOARDS_PATH}/create`}>
        <DashboardView initialViewMode={'edit'} />
      </Route>
      <Route strict path={`${DASHBOARDS_PATH}/:detailName/edit`}>
        <HashDashboardLinkRedirect />
        <DashboardView initialViewMode={'edit'} />
      </Route>
      <Route strict path={`${DASHBOARDS_PATH}/:detailName`}>
        <HashDashboardLinkRedirect />
        <DashboardView initialViewMode={'view'} />
      </Route>
    </Routes>
  );
};
export const DashboardsViewContainer = React.memo(DashboardsViewContainerComponent);

/**
 * Opens the dashboard of a Security dashboard URL, `/dashboards/<id>` or `/dashboards/<id>/edit`,
 * in the native Dashboards app. A legacy hash link, `#/dashboard/<id>` or `#/view/<id>`, takes
 * precedence over the path, as it does on the legacy pages.
 */
const NativeDashboardIdRedirect = () => {
  const { detailName } = useParams<{ detailName: string }>();
  const dashboardId =
    getLegacyDashboardMatchFromHash(window.location.hash)?.dashboardId ?? detailName;

  return <NativeDashboardRedirect target={{ page: 'view', dashboardId }} />;
};

const NativeDashboardsViewRedirectComponent = () => (
  <Routes>
    <Route strict path={`${DASHBOARDS_PATH}/create`}>
      <NativeDashboardRedirect target={{ page: 'create' }} />
    </Route>
    <Route strict path={`${DASHBOARDS_PATH}/:detailName`}>
      <NativeDashboardIdRedirect />
    </Route>
  </Routes>
);
export const NativeDashboardsViewRedirect = React.memo(NativeDashboardsViewRedirectComponent);
