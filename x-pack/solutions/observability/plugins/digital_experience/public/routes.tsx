/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { createRouter, Outlet } from '@kbn/typed-react-router-config';
import { DigitalExperienceLayout } from './application/digital_experience_layout';
import { useDigitalExperienceParams } from './hooks/use_digital_experience_params';
import { APPLICATION_TYPE } from '../common/application_source';
import type { ApplicationTabId, ReportTemplateId } from '../common/types/applications';
import { ApplicationPage } from './pages/application_details/application_page';
import { FrustrationPage } from './pages/frustration/frustration_page';
import { VersionsPage } from './pages/versions/versions_page';
import { ApplicationsListPage } from './pages/applications_list/applications_list_page';
import { MobileSessionDetailPage } from './pages/mobile_session_detail/mobile_session_detail_page';
import { SessionDetailPage } from './pages/session_detail/session_detail_page';
import { createDigitalExperienceRoutes, type DigitalExperienceRoutes } from './route_definitions';

function ApplicationRoute({ tab, report }: { tab: ApplicationTabId; report?: ReportTemplateId }) {
  const {
    path: { serviceName },
    query: { source, applicationType },
  } = useDigitalExperienceParams('/{serviceName}');
  return (
    <ApplicationPage
      serviceName={serviceName}
      source={source}
      applicationType={applicationType}
      selectedTab={tab}
      report={report}
    />
  );
}

function SessionDetailRoute() {
  const {
    path: { serviceName, sessionId },
    query: { applicationType },
  } = useDigitalExperienceParams('/{serviceName}/sessions/{sessionId}');
  return applicationType === APPLICATION_TYPE.mobile ? (
    <MobileSessionDetailPage serviceName={serviceName} sessionId={sessionId} />
  ) : (
    <SessionDetailPage serviceName={serviceName} sessionId={sessionId} />
  );
}

function FrustrationRoute() {
  const {
    path: { serviceName },
    query: { source },
  } = useDigitalExperienceParams('/{serviceName}/frustration');
  return <FrustrationPage serviceName={serviceName} source={source} />;
}

function VersionsRoute() {
  const {
    path: { serviceName },
    query: { source },
  } = useDigitalExperienceParams('/{serviceName}/versions');
  return <VersionsPage serviceName={serviceName} source={source} />;
}

const digitalExperienceRoutes = createDigitalExperienceRoutes({
  layout: <DigitalExperienceLayout />,
  applicationOutlet: <Outlet />,
  sessionDetail: <SessionDetailRoute />,
  frustration: <FrustrationRoute />,
  versions: <VersionsRoute />,
  sessions: <ApplicationRoute tab="sessions" />,
  journeys: <ApplicationRoute tab="journeys" />,
  errors: <ApplicationRoute tab="errors" />,
  network: <ApplicationRoute tab="network" />,
  reportsScorecard: <ApplicationRoute tab="reports" report="scorecard" />,
  reports: <ApplicationRoute tab="reports" />,
  crashes: <ApplicationRoute tab="crashes" />,
  alerts: <ApplicationRoute tab="alerts" />,
  overview: <ApplicationRoute tab="overview" />,
  applicationsList: <ApplicationsListPage />,
});

export type { DigitalExperienceRoutes };

export const digitalExperienceRouter = createRouter(digitalExperienceRoutes);
