/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import moment from 'moment-timezone';
import { ENVIRONMENT_ALL_VALUE } from '@kbn/apm-types';
import type { Logger } from '@kbn/core/server';
import { addSpaceIdToPath } from '@kbn/core-spaces-common';
import type { AuthorizationServiceSetup } from '@kbn/security-plugin-types-server';
import { ExecutionError } from '@kbn/workflows/server';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { z } from '@kbn/zod/v4';
import { APM_API_PRIVILEGE, DIGITAL_EXPERIENCE_API_PRIVILEGES } from '../../common/feature';
import { translateKuery } from '../../common/kuery';
import { DigitalExperienceLocatorDefinition } from '../../common/locator';
import { parseOverviewFiltersParam } from '../../common/overview_filters_param';
import {
  getScorecardReportStepCommonDefinition,
  InputSchema,
} from '../../common/step_types/get_scorecard_report_step';
import type { ScorecardReport } from '../../common/types/scorecard';
import { createDigitalExperienceTracedEsClient } from '../lib/create_digital_experience_traced_es_client';
import { getScorecardReport } from '../lib/report/get_scorecard_report';
import { buildScorecardSummary } from '../lib/report/scorecard_summary';

const scorecardLocator = new DigitalExperienceLocatorDefinition();

const buildScorecardUrl = async (
  report: ScorecardReport,
  kibanaUrl: string | undefined,
  spaceId: string | undefined,
  scope?: { filters?: string; kuery?: string }
): Promise<string | undefined> => {
  if (!kibanaUrl) {
    return undefined;
  }
  const { app, path } = await scorecardLocator.getLocation({
    serviceName: report.serviceName,
    tab: 'reports',
    report: 'scorecard',
    rangeFrom: new Date(report.period.start).toISOString(),
    rangeTo: new Date(report.period.end).toISOString(),
    ...(report.environment && report.environment !== ENVIRONMENT_ALL_VALUE
      ? { environment: report.environment }
      : {}),
    ...(scope?.filters ? { filters: scope.filters } : {}),
    ...(scope?.kuery ? { kuery: scope.kuery } : {}),
  });
  return addSpaceIdToPath(kibanaUrl, spaceId, `/app/${app}${path}`);
};

export const getScorecardReportStepDefinition = (
  coreLogger: Logger,
  getAuthz: () => Promise<AuthorizationServiceSetup | undefined>
) =>
  createServerStepDefinition({
    ...getScorecardReportStepCommonDefinition,
    handler: async ({ input: renderedInput, contextManager, abortSignal, logger }) => {
      try {
        // The runner passes templated values on without validating them again.
        const parsed = InputSchema.safeParse(renderedInput);
        if (!parsed.success) {
          return {
            error: new ExecutionError({
              type: 'ValidationError',
              message: z.prettifyError(parsed.error),
            }),
          };
        }
        const {
          service_name: serviceName,
          environment,
          filters: rawFilters,
          kuery: rawKuery,
          lookback_days: lookbackDays,
          time_zone: timeZone,
        } = parsed.data;

        if (moment.tz.zone(timeZone) === null) {
          return {
            error: new ExecutionError({
              type: 'ValidationError',
              message: `Unknown time zone: ${timeZone}`,
            }),
          };
        }

        const normalizedFilters = rawFilters?.trim() || undefined;
        let parsedFilters;
        if (normalizedFilters) {
          const parsedParam = parseOverviewFiltersParam(normalizedFilters);
          if ('issue' in parsedParam) {
            return {
              error: new ExecutionError({
                type: 'ValidationError',
                message: parsedParam.issue,
              }),
            };
          }
          parsedFilters = parsedParam.filters;
        }

        const normalizedKuery = rawKuery?.trim() || undefined;
        let translatedKuery;
        if (normalizedKuery) {
          const translation = translateKuery(normalizedKuery);
          if ('issue' in translation) {
            return {
              error: new ExecutionError({
                type: 'ValidationError',
                message: translation.issue,
              }),
            };
          }
          translatedKuery = translation.query;
        }

        // The scoped client only enforces index privileges; the route also requires these.
        const authz = await getAuthz();
        const request = contextManager.getFakeRequest();
        if (authz?.mode.useRbacForRequest(request)) {
          const { hasAllRequested } = await authz.checkPrivilegesDynamicallyWithRequest(request)({
            kibana: [
              authz.actions.api.get(DIGITAL_EXPERIENCE_API_PRIVILEGES.read),
              authz.actions.api.get(APM_API_PRIVILEGE),
            ],
          });
          if (!hasAllRequested) {
            return {
              error: new ExecutionError({
                type: 'PermissionError',
                message:
                  'The workflow’s user is not authorized to get the Digital Experience scorecard',
              }),
            };
          }
        }

        // Snap to full days ending yesterday in the report's time zone, matching the Reports page.
        const startOfToday = moment.tz(Date.now(), timeZone).startOf('day');
        const start = startOfToday.clone().subtract(lookbackDays, 'days').valueOf();
        const end = startOfToday.valueOf();
        const normalizedEnvironment =
          environment === ENVIRONMENT_ALL_VALUE ? undefined : environment;

        const report = await getScorecardReport({
          esClient: createDigitalExperienceTracedEsClient({
            client: contextManager.getScopedEsClient(),
            logger: coreLogger,
            abortSignal,
          }),
          serviceName,
          start,
          end,
          environment: normalizedEnvironment,
          ...(parsedFilters ? { filters: parsedFilters } : {}),
          ...(translatedKuery ? { kuery: translatedKuery } : {}),
        });

        const workflowContext = contextManager.getContext();
        const scorecardUrl = await buildScorecardUrl(
          report,
          workflowContext?.kibanaUrl,
          workflowContext?.workflow?.spaceId ?? request.spaceId,
          { filters: normalizedFilters, kuery: normalizedKuery }
        );

        return {
          output: {
            report,
            summary: buildScorecardSummary(report, timeZone, scorecardUrl, {
              filters: parsedFilters,
              kuery: normalizedKuery,
            }),
          },
        };
      } catch (error) {
        logger.error('Could not get the Digital Experience scorecard', error);
        if (error instanceof ExecutionError) {
          return { error };
        }
        return {
          error: new Error(
            error instanceof Error
              ? error.message
              : 'Could not get the Digital Experience scorecard'
          ),
        };
      }
    },
  });
