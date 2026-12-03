/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SCORECARD_PDF_PATH } from '../../../common/report_routes';
import type { ScorecardReport } from '../../../common/types/scorecard';
import { getScorecardReport } from '../../lib/report/get_scorecard_report';
import { toPdfFileName, toPdfResponseOptions } from '../../lib/report/pdf/pdf_file';
import { renderScorecardPdf } from '../../lib/report/scorecard_pdf';
import {
  APPLICATION_TAB_ROUTE_OPTIONS,
  APPLICATION_TAB_ROUTE_SECURITY,
  filteredApplicationTabRouteParams,
  toApplicationSearch,
} from '../application_tab_route';
import { createDigitalExperienceServerRoute } from '../create_digital_experience_server_route';

export const APPLICATION_SCORECARD_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/report/scorecard' as const;

export const APPLICATION_SCORECARD_PDF_ENDPOINT = `GET ${SCORECARD_PDF_PATH}` as const;

const scorecardRoute = createDigitalExperienceServerRoute({
  endpoint: APPLICATION_SCORECARD_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: filteredApplicationTabRouteParams,
  handler: async (resources): Promise<ScorecardReport> =>
    getScorecardReport({ ...(await toApplicationSearch(resources)), includeFilterOptions: true }),
});

const scorecardPdfRoute = createDigitalExperienceServerRoute({
  endpoint: APPLICATION_SCORECARD_PDF_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: filteredApplicationTabRouteParams,
  handler: async (resources) => {
    const report = await getScorecardReport(await toApplicationSearch(resources));
    const pdf = await renderScorecardPdf(report);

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
