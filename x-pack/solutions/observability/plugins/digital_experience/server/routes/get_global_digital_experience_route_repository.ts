/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { alertsRouteRepository } from './alerts/route';
import { apdexRouteRepository } from './apdex/route';
import { applicationsRouteRepository } from './applications/route';
import { applicationsIngestRouteRepository } from './applications/ingest/route';
import { attributesRouteRepository } from './attributes/route';
import { errorDetailsRouteRepository } from './error_details/route';
import { errorOccurrenceRouteRepository } from './error_occurrence/route';
import { errorsRouteRepository } from './errors/route';
import { journeysRouteRepository } from './journeys/route';
import { mobileCrashesRouteRepository } from './mobile/crashes/route';
import { mobileRouteRepository } from './mobile/route';
import { mobileSessionsRouteRepository } from './mobile/sessions/route';
import { networkCoverageRouteRepository, networkRouteRepository } from './network/route';
import { overviewRouteRepository } from './overview/route';
import { reportRouteRepository } from './report/route';
import { scheduledReportsRouteRepository } from './report/scheduled_routes';
import { sessionsRouteRepository } from './sessions/route';
import { sessionsSettingsRouteRepository } from './sessions/settings_route';
import { settingsRouteRepository } from './settings/route';
import { usageRouteRepository } from './usage/route';
import { savedViewsRouteRepository } from './views/route';

export const getGlobalDigitalExperienceServerRouteRepository = () => ({
  ...alertsRouteRepository,
  ...apdexRouteRepository,
  ...applicationsRouteRepository,
  ...applicationsIngestRouteRepository,
  ...attributesRouteRepository,
  ...mobileRouteRepository,
  ...mobileCrashesRouteRepository,
  ...mobileSessionsRouteRepository,
  ...overviewRouteRepository,
  ...usageRouteRepository,
  ...errorDetailsRouteRepository,
  ...errorOccurrenceRouteRepository,
  ...errorsRouteRepository,
  ...journeysRouteRepository,
  ...reportRouteRepository,
  ...scheduledReportsRouteRepository,
  ...networkRouteRepository,
  ...networkCoverageRouteRepository,
  ...sessionsRouteRepository,
  ...savedViewsRouteRepository,
  ...sessionsSettingsRouteRepository,
  ...settingsRouteRepository,
});

export type DigitalExperienceServerRouteRepository = ReturnType<
  typeof getGlobalDigitalExperienceServerRouteRepository
>;
