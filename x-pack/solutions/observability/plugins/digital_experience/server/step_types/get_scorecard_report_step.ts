/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import moment from 'moment-timezone';
import { ENVIRONMENT_ALL_VALUE } from '@kbn/apm-types';
import type { ElasticsearchClient, KibanaRequest, Logger } from '@kbn/core/server';
import { addSpaceIdToPath } from '@kbn/core-spaces-common';
import type { AuthorizationServiceSetup } from '@kbn/security-plugin-types-server';
import { DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID } from '@kbn/workflows/managed';
import { ExecutionError } from '@kbn/workflows/server';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { z } from '@kbn/zod/v4';
import { APM_API_PRIVILEGE, DIGITAL_EXPERIENCE_API_PRIVILEGES } from '../../common/feature';
import { translateKuery } from '../../common/kuery';
import type { OverviewFilters } from '../../common/overview_filters';
import { DigitalExperienceLocatorDefinition } from '../../common/locator';
import {
  encodeOverviewFilters,
  parseOverviewFiltersParam,
} from '../../common/overview_filters_param';
import {
  getScorecardReportStepCommonDefinition,
  InputSchema,
  ReportLinkSchema,
} from '../../common/step_types/get_scorecard_report_step';
import type { ScorecardReport } from '../../common/types/scorecard';
import { createDigitalExperienceTracedEsClient } from '../lib/create_digital_experience_traced_es_client';
import type { DigitalExperienceIndices } from '../../common/indices';
import { getScorecardReport } from '../lib/report/get_scorecard_report';
import { hasRegression } from '../lib/report/has_regression';
import { buildScorecardChatSummary } from '../lib/report/scorecard_chat_summary';
import { buildScorecardSummary } from '../lib/report/scorecard_summary';
import type { SummariesReach } from '../services/sessions/summaries_reach';

const scorecardLocator = new DigitalExperienceLocatorDefinition();

/**
 * The link percent-encoded, so it is plain ASCII whatever a page or a filter is called. The
 * summaries take it whatever its length; only the PDF has a limit, see `toPdfLink`.
 */
const toHref = (url: string): string | undefined => {
  try {
    return new URL(url).href;
  } catch {
    return undefined;
  }
};

/** The link as the PDF carries it, or `undefined` when it is too long for the report to take. */
const toPdfLink = (href: string | undefined): string | undefined =>
  href !== undefined && ReportLinkSchema.safeParse(href).success ? href : undefined;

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
    // The scorecard reads EDOT Browser data only; without the source the app opens a classic RUM page.
    source: 'otel',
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
  return toHref(addSpaceIdToPath(kibanaUrl, spaceId, `/app/${app}${path}`));
};

/** The Reports tab of the application with the scheduled report open, to customize or stop it. */
const buildManageUrl = async (
  serviceName: string,
  scheduleId: string,
  kibanaUrl: string | undefined,
  spaceId: string | undefined
): Promise<string | undefined> => {
  if (!kibanaUrl) {
    return undefined;
  }
  const { app, path } = await scorecardLocator.getLocation({
    serviceName,
    source: 'otel',
    tab: 'reports',
    schedule: scheduleId,
  });
  return addSpaceIdToPath(kibanaUrl, spaceId, `/app/${app}${path}`);
};

/** The indices a scheduled scorecard reads, and the client to read them with when it is routed. */
export interface ScorecardSearchContext {
  indices: DigitalExperienceIndices;
  summaries: SummariesReach | null;
  /** Set under cross-project search: a client of the user routed to the space's projects. */
  esClient?: ElasticsearchClient;
}

export const getScorecardReportStepDefinition = (
  coreLogger: Logger,
  getAuthz: () => Promise<AuthorizationServiceSetup | undefined>,
  /**
   * What the workflow's searches read, as its user, in the space it runs in: the index expressions,
   * and under cross-project search a client routed to the space's projects, which the step uses in
   * place of its origin-only one.
   */
  getSearchContext: (request: KibanaRequest) => Promise<ScorecardSearchContext>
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
          only_on_regression: onlyOnRegression,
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
        let parsedFilters: OverviewFilters | undefined;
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

        // The remote clusters the space's settings select, as the views of the space read them, or
        // under cross-project search the projects it routes to.
        const { indices, summaries, esClient: routedEsClient } = await getSearchContext(request);
        const report = await getScorecardReport({
          esClient: createDigitalExperienceTracedEsClient({
            client: routedEsClient ?? contextManager.getScopedEsClient(),
            logger: coreLogger,
            abortSignal,
          }),
          indices,
          summaries,
          signal: abortSignal,
          serviceName,
          start,
          end,
          environment: normalizedEnvironment,
          ...(parsedFilters ? { filters: parsedFilters } : {}),
          ...(translatedKuery ? { kuery: translatedKuery } : {}),
        });

        const workflowContext = contextManager.getContext();
        const kibanaUrl = workflowContext?.kibanaUrl;
        const spaceId = workflowContext?.workflow?.spaceId ?? request.spaceId;
        const scorecardUrl = await buildScorecardUrl(report, kibanaUrl, spaceId, {
          filters: normalizedFilters,
          kuery: normalizedKuery,
        });
        // The scorecard of one worst page: the same scope with a filter on that page.
        const pageLinks = new Map<string, string>();
        await Promise.all(
          report.worstPages.map(async ({ page }) => {
            const pageUrl = await buildScorecardUrl(report, kibanaUrl, spaceId, {
              filters: encodeOverviewFilters({
                ...parsedFilters,
                pageUrl: [{ value: page, exclude: false }],
              }),
              kuery: normalizedKuery,
            });
            if (pageUrl) {
              pageLinks.set(page, pageUrl);
            }
          })
        );

        // Only a scheduled report of Digital Experience has a schedule to customize: a workflow
        // cloned from one has an ID of its own.
        const workflowId = workflowContext?.workflow?.id;
        const manageUrl =
          workflowId?.startsWith(`${DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID}-`) === true
            ? await buildManageUrl(report.serviceName, workflowId, kibanaUrl, spaceId)
            : undefined;

        const pdfReportLink = toPdfLink(scorecardUrl);
        const regression = hasRegression(report);
        // Whoever runs a report by hand wants to see it, with or without a regression.
        const startedByHand = workflowContext?.execution?.triggeredBy === 'manual';
        const scope = { filters: parsedFilters, kuery: normalizedKuery };
        return {
          output: {
            report,
            links: {
              ...(pdfReportLink ? { report: pdfReportLink } : {}),
              pages: Object.fromEntries([...pageLinks].filter(([, url]) => toPdfLink(url))),
            },
            has_regression: regression,
            should_send: !onlyOnRegression || regression || startedByHand,
            summary: buildScorecardSummary(
              report,
              timeZone,
              scorecardUrl,
              scope,
              pageLinks,
              manageUrl
            ),
            slack_summary: buildScorecardChatSummary(
              'slack',
              report,
              timeZone,
              scorecardUrl,
              scope,
              manageUrl
            ),
            teams_summary: buildScorecardChatSummary(
              'teams',
              report,
              timeZone,
              scorecardUrl,
              scope,
              manageUrl
            ),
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
