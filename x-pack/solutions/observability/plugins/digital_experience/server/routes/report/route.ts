/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import { SCORECARD_PDF_PATH } from '../../../common/report_routes';
import type { ScorecardReport } from '../../../common/types/scorecard';
import { getSummariesReachFor } from '../../lib/helpers/get_summaries_reach_for';
import { getScorecardReport } from '../../lib/report/get_scorecard_report';
import { toPdfFileName, toPdfResponseOptions } from '../../lib/report/pdf/pdf_file';
import { renderScorecardPdf } from '../../lib/report/scorecard_pdf';
import {
  APPLICATION_TAB_ROUTE_OPTIONS,
  APPLICATION_TAB_ROUTE_SECURITY,
  filteredApplicationTabRouteParams,
  toApplicationSearch,
} from '../application_tab_route';
import {
  createDigitalExperienceServerRoute,
  type DigitalExperienceRouteHandlerResources,
} from '../create_digital_experience_server_route';
import { getRequestAbortedSignal } from '../get_request_aborted_signal';
import {
  filteredTimeRangeShape,
  isStartBeforeEnd,
  serviceNameParam,
  START_AFTER_END_ISSUE,
  timeZoneShape,
} from '../params';

export const APPLICATION_SCORECARD_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/report/scorecard' as const;

export const APPLICATION_SCORECARD_PDF_ENDPOINT = `GET ${SCORECARD_PDF_PATH}` as const;

const scorecardSearch = async (
  resources: Parameters<typeof toApplicationSearch>[0] &
    Pick<DigitalExperienceRouteHandlerResources, 'getSessionsServices'>
) => {
  const search = await toApplicationSearch(resources);
  const { getSessionsServices, logger, request } = resources;
  return {
    ...search,
    signal: getRequestAbortedSignal(request.events.aborted$),
    summaries: await getSummariesReachFor({ indices: search.indices, getSessionsServices, logger }),
  };
};

const scorecardRoute = createDigitalExperienceServerRoute({
  endpoint: APPLICATION_SCORECARD_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: filteredApplicationTabRouteParams,
  handler: async (resources): Promise<ScorecardReport> =>
    getScorecardReport({ ...(await scorecardSearch(resources)), includeFilterOptions: true }),
});

/** The params of the scorecard's route, and the time zone the days of the PDF's periods are in. */
const scorecardPdfParams = lazySchema(() =>
  z.object({
    path: z.object({ serviceName: serviceNameParam() }),
    query: z
      .object({ ...filteredTimeRangeShape(), ...timeZoneShape() })
      .refine(isStartBeforeEnd, START_AFTER_END_ISSUE),
  })
);

const scorecardPdfRoute = createDigitalExperienceServerRoute({
  endpoint: APPLICATION_SCORECARD_PDF_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: scorecardPdfParams,
  handler: async (resources) => {
    const report = await getScorecardReport(await scorecardSearch(resources));
    const pdf = await renderScorecardPdf(report, {
      timeZone: resources.params.query.timeZone,
    });

    return resources.response.ok(
      toPdfResponseOptions({
        pdf,
        fileName: toPdfFileName({
          reportKind: 'scorecard',
          subject: report.serviceName,
          generatedAt: report.generatedAt,
        }),
      })
    );
  },
});

/** The scorecard report routes, keyed by their endpoints; `plugin.ts` registers them. */
export const reportRouteRepository = { ...scorecardRoute, ...scorecardPdfRoute };
