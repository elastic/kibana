/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { RouteComponentProps, RouteProps } from 'react-router-dom';
import { Redirect } from 'react-router-dom';
import { AlertSummaryContainer } from './pages/alert_summary';
import { DetonateContainer } from './pages/detonate';
import { ThreatCommandsContainer, ThreatHuntsContainer } from './pages/threat_intel';
import {
  ALERT_DETECTIONS,
  ALERT_SUMMARY_PATH,
  ALERTS_PATH,
  ATTACKS_PATH,
  DETECTIONS_PATH,
  DETONATE_PATH,
  THREAT_COMMANDS_PATH,
  THREAT_HUNTS_PATH,
  SecurityPageName,
} from '../../common/constants';
import { PluginTemplateWrapper } from '../common/components/plugin_template_wrapper';
import { Alerts } from './pages/alerts';
import { Attacks } from './pages/attacks';
import { withSecurityRoutePageWrapper } from '../common/components/security_route_page_wrapper';
import { AlertDetectionsLandingPage } from './pages/landing';

const AlertsRoutes = () => (
  <PluginTemplateWrapper>
    <Alerts />
  </PluginTemplateWrapper>
);

const AttacksRoutes = () => (
  <PluginTemplateWrapper>
    <Attacks />
  </PluginTemplateWrapper>
);

const AlertDetectionsLandingRoutes = () => {
  return (
    <PluginTemplateWrapper>
      <AlertDetectionsLandingPage />
    </PluginTemplateWrapper>
  );
};

const DetectionsRedirects = ({ location }: RouteComponentProps) =>
  location.pathname === DETECTIONS_PATH ? (
    <Redirect to={{ ...location, pathname: ALERTS_PATH }} />
  ) : (
    <Redirect to={{ ...location, pathname: location.pathname.replace(DETECTIONS_PATH, '') }} />
  );

export const routes: RouteProps[] = [
  {
    path: DETECTIONS_PATH,
    component: withSecurityRoutePageWrapper(DetectionsRedirects, SecurityPageName.detections),
  },
  {
    path: ALERTS_PATH,
    component: withSecurityRoutePageWrapper(AlertsRoutes, SecurityPageName.alerts),
  },
  {
    path: ATTACKS_PATH,
    component: withSecurityRoutePageWrapper(AttacksRoutes, SecurityPageName.attacks),
  },
  {
    path: DETONATE_PATH,
    component: withSecurityRoutePageWrapper(DetonateContainer, SecurityPageName.detonate),
  },
  {
    path: THREAT_HUNTS_PATH,
    component: withSecurityRoutePageWrapper(ThreatHuntsContainer, SecurityPageName.threatHunts),
  },
  {
    path: THREAT_COMMANDS_PATH,
    component: withSecurityRoutePageWrapper(
      ThreatCommandsContainer,
      SecurityPageName.threatCommands
    ),
  },
  {
    path: ALERT_DETECTIONS,
    component: withSecurityRoutePageWrapper(
      AlertDetectionsLandingRoutes,
      SecurityPageName.alertDetections
    ),
  },
  {
    path: ALERT_SUMMARY_PATH,
    component: withSecurityRoutePageWrapper(AlertSummaryContainer, SecurityPageName.alertSummary),
  },
];
