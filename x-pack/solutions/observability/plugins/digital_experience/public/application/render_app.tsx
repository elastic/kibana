/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ComponentProps } from 'react';
import React from 'react';
import ReactDOM from 'react-dom';
import type { ActionsPublicPluginSetup } from '@kbn/actions-plugin/public';
import type { AppMountParameters, CoreStart } from '@kbn/core/public';
import { APP_WRAPPER_CLASS } from '@kbn/core/public';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { RedirectAppLinks } from '@kbn/shared-ux-link-redirect-app';
import { RouteRenderer, RouterProvider } from '@kbn/typed-react-router-config';
import { RouteBreadcrumbsContextProvider } from '../breadcrumbs/route_breadcrumbs_context';
import { RemountOnRemoteClustersChange } from '../components/remote_clusters/remount_on_remote_clusters_change';
import { digitalExperienceRouter } from '../routes';
import type { DigitalExperienceStartDeps } from '../types';
import { SessionsQueryRedirect } from './sessions_query_redirect';

const router = digitalExperienceRouter as unknown as ComponentProps<
  typeof RouterProvider
>['router'];

export const renderApp = ({
  core,
  pluginsStart,
  appMountParameters,
  validateEmailAddresses,
}: {
  core: CoreStart;
  pluginsStart: DigitalExperienceStartDeps;
  appMountParameters: AppMountParameters;
  validateEmailAddresses?: ActionsPublicPluginSetup['validateEmailAddresses'];
}) => {
  const { element, history } = appMountParameters;
  const { PageTemplate } = pluginsStart.observabilityShared.navigation;

  ReactDOM.render(
    core.rendering.addContext(
      <KibanaContextProvider services={{ ...core, ...pluginsStart, validateEmailAddresses }}>
        <RouterProvider history={history} router={router}>
          <div className={APP_WRAPPER_CLASS} data-test-subj="digitalExperienceMainContainer">
            {/* In-app links (getUrlForApp hrefs) navigate through the app's history instead of
            reloading Kibana. */}
            <RedirectAppLinks coreStart={{ application: core.application }}>
              {/* Clean up invalid Sessions list values before breadcrumbs and pages read them. */}
              <SessionsQueryRedirect>
                <RouteBreadcrumbsContextProvider>
                  {/* Unpadded, so each page's AppHeader spans the page; pages pad their own content. */}
                  <PageTemplate pageSectionProps={{ paddingSize: 'none' }}>
                    <RemountOnRemoteClustersChange>
                      <RouteRenderer />
                    </RemountOnRemoteClustersChange>
                  </PageTemplate>
                </RouteBreadcrumbsContextProvider>
              </SessionsQueryRedirect>
            </RedirectAppLinks>
          </div>
        </RouterProvider>
      </KibanaContextProvider>
    ),
    element
  );

  return () => {
    // The embedded Classic RUM dashboard starts a search session, which the app must clear on leave.
    pluginsStart.data.search.session.clear();
    ReactDOM.unmountComponentAtNode(element);
  };
};
