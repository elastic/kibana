/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import type { ReactNode } from 'react';
import { EuiPageSection } from '@elastic/eui';
import { AppHeader } from '@kbn/app-header';
import type { DashboardApi } from '@kbn/dashboard-plugin/public';
import { APPLICATION_SOURCE } from '../../common/application_source';
import type { ApplicationSource } from '../../common/types/applications';
import { useRouteBreadcrumb } from '../breadcrumbs/use_route_breadcrumb';
import { useApplicationLinks } from '../hooks/use_application_links';
import { useSaveAsDashboardMenu } from '../pages/frustration/use_save_as_dashboard_menu';

/**
 * A page of an EDOT Browser application that is a dashboard, opened from its Overview and not a
 * tab: the breadcrumbs, the header with its back link and its Save as dashboard action, and a
 * prompt for the applications that report no EDOT Browser data. The body is given the callback
 * with which its dashboard hands over its API.
 */
export function ApplicationDashboardPage({
  serviceName,
  source,
  title,
  description,
  breadcrumbLabel,
  saveAsDashboardTestId,
  classicUnavailable,
  children,
}: {
  serviceName: string;
  source: ApplicationSource;
  title: string;
  description: string;
  /** The page's name in the breadcrumbs, after the application. */
  breadcrumbLabel: string;
  saveAsDashboardTestId?: string;
  /** What a Classic RUM application sees in place of the body. */
  classicUnavailable: ReactNode;
  children: (onDashboardApiChange: (api: DashboardApi | undefined) => void) => ReactNode;
}) {
  const { overviewHref } = useApplicationLinks(serviceName, source);
  const [dashboardApi, setDashboardApi] = useState<DashboardApi | undefined>();
  const menu = useSaveAsDashboardMenu(dashboardApi, saveAsDashboardTestId);

  useRouteBreadcrumb([{ text: serviceName, href: overviewHref }, { text: breadcrumbLabel }]);

  return (
    <>
      <AppHeader
        title={title}
        description={description}
        back={{ href: overviewHref, label: serviceName }}
        menu={menu}
      />
      {source === APPLICATION_SOURCE.otel ? (
        <EuiPageSection paddingSize="m" restrictWidth={false}>
          {children(setDashboardApi)}
        </EuiPageSection>
      ) : (
        classicUnavailable
      )}
    </>
  );
}
