/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { i18n } from '@kbn/i18n';
import { Route, Routes } from '@kbn/shared-ux-router';
import { Redirect, useRouteMatch } from 'react-router-dom';
import { ExternalSourcesPage } from '../pages/external_sources_page/external_sources_page';
import { useAlertingV2ExperimentalFeatures } from '../hooks/use_alerting_v2_experimental_features';
import { useBreadcrumbs } from '../hooks/use_breadcrumbs';
import { RequireAlertingPrivilege } from '../components/require_alerting_privilege';

/**
 * External sources. Only reachable while the space has the `alerting:v2:experimentalFeatures`
 * setting on. The host app is already inaccessible while `alerting:v2:enabled` is off.
 */
export const ExternalSourcesApp = () => {
  // Set here, above the privilege gate, so the interstitial shows the page's breadcrumbs too.
  useBreadcrumbs('external_sources_list');
  const { path } = useRouteMatch();
  const isEnabled = useAlertingV2ExperimentalFeatures();
  const pageName = i18n.translate('xpack.alertingV2.externalSourcesApp.pageName', {
    defaultMessage: 'External Sources',
  });

  if (!isEnabled) {
    return <Redirect to="/" />;
  }

  return (
    <RequireAlertingPrivilege features={['alerts']} pageName={pageName}>
      <Routes>
        <Route exact path={path}>
          <ExternalSourcesPage />
        </Route>
      </Routes>
    </RequireAlertingPrivilege>
  );
};
