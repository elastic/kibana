/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IKibanaResponse, Logger } from '@kbn/core/server';
import type { ScheduleMonitoringEngineResponse } from '../../../../../common/api/entity_analytics';
import {
  API_VERSIONS,
  APP_ID,
  MONITORING_ENGINE_SCHEDULE_NOW_URL,
} from '../../../../../common/constants';
import type { EntityAnalyticsRoutesDeps } from '../../types';
import { withMinimumLicense } from '../../utils/with_minimum_license';
import { engineRetiredResponse } from './engine_retired';

export const scheduleNowMonitoringEngineRoute = (
  router: EntityAnalyticsRoutesDeps['router'],
  logger: Logger,
  { experimentalFeatures }: EntityAnalyticsRoutesDeps['config'],
  docLinks: EntityAnalyticsRoutesDeps['docLinks']
) => {
  router.versioned
    .post({
      access: 'public',
      path: MONITORING_ENGINE_SCHEDULE_NOW_URL,
      spaceIsolated: false,
      security: {
        authz: {
          requiredPrivileges: ['securitySolution', `${APP_ID}-entity-analytics`],
        },
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        validate: {},
        ...(experimentalFeatures.entityAnalyticsEntityStoreV2
          ? {
              options: {
                deprecated: {
                  documentationUrl: docLinks.links.securitySolution.entityAnalytics.api,
                  severity: 'warning',
                  reason: { type: 'remove' },
                },
              },
            }
          : {}),
      },
      withMinimumLicense(
        async (
          _context,
          _request,
          response
        ): Promise<IKibanaResponse<ScheduleMonitoringEngineResponse>> => {
          logger.debug('Privilege monitoring engine schedule requested, but the engine is retired');
          return engineRetiredResponse(response);
        },
        'platinum'
      )
    );
};
