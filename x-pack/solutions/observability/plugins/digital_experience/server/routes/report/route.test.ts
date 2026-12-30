/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NEVER } from 'rxjs';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { encodeOverviewFilters } from '../../../common/overview_filters_param';
import type { ScorecardReport } from '../../../common/types/scorecard';
import { getSummariesReachFor } from '../../lib/helpers/get_summaries_reach_for';
import { getScorecardReport } from '../../lib/report/get_scorecard_report';
import { asDrawn, contentOfPage } from '../../lib/report/pdf/pdf_test_helpers';
import {
  APPLICATION_SCORECARD_ENDPOINT,
  APPLICATION_SCORECARD_PDF_ENDPOINT,
  reportRouteRepository,
} from './route';

jest.mock('../../lib/report/get_scorecard_report');
jest.mock('../../lib/helpers/get_summaries_reach_for');

const mockedReport = jest.mocked(getScorecardReport);

const START = '2021-01-18T12:00:00.000Z';
const END = '2021-01-18T14:00:00.000Z';
const summaries = { from: 0, summarizedFrom: 0, until: Date.parse(END), lagThresholdMs: 300000 };

const REPORT = {
  serviceName: 'shop',
  period: { start: Date.parse(START), end: Date.parse(END) },
  previousPeriod: { start: Date.parse(START) - 7200000, end: Date.parse(START) },
  coreWebVitals: {
    current: { status: 'notAssessed', failing: [] },
    previous: { status: 'notAssessed', failing: [] },
  },
  generatedAt: Date.parse(END),
  sections: [],
  worstPages: [],
} as unknown as ScorecardReport;

const esClient = { search: jest.fn() };

const ok = jest.fn((options: unknown) => options);

const runHandler = (
  endpoint: typeof APPLICATION_SCORECARD_ENDPOINT | typeof APPLICATION_SCORECARD_PDF_ENDPOINT,
  query: {
    start: string;
    end: string;
    environment?: string;
    filters?: string;
    kuery?: string;
    timeZone?: string;
  }
) => {
  const handler = reportRouteRepository[endpoint].handler as unknown as (
    resources: unknown
  ) => Promise<unknown>;
  return handler({
    params: { path: { serviceName: 'shop' }, query },
    context: {
      core: Promise.resolve({
        elasticsearch: { client: { asCurrentUser: esClient } },
        featureFlags: { getBooleanValue: jest.fn().mockResolvedValue(true) },
      }),
    },
    request: { events: { aborted$: NEVER } },
    response: { ok },
    plugins: {},
    isServerless: false,
    isUxEnabled: true,
    logger: loggingSystemMock.createLogger(),
    getSessionsServices: jest.fn(),
    isCrossProjectSearch: () => false,
  });
};

describe('GET /internal/digital_experience/applications/{serviceName}/report/scorecard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedReport.mockResolvedValue(REPORT);
    jest.mocked(getSummariesReachFor).mockResolvedValue(summaries);
  });

  it.each([APPLICATION_SCORECARD_ENDPOINT, APPLICATION_SCORECARD_PDF_ENDPOINT])(
    'passes the available summary coverage to %s',
    async (endpoint) => {
      await runHandler(endpoint, { start: START, end: END });
      expect(mockedReport).toHaveBeenCalledWith(expect.objectContaining({ summaries }));
    }
  );

  it('answers with the scorecard of the application over the requested range', async () => {
    const encodedFilters = encodeOverviewFilters({
      device: [{ value: 'Mobile', exclude: false }],
    });
    const result = await runHandler(APPLICATION_SCORECARD_ENDPOINT, {
      start: START,
      end: END,
      environment: 'production',
      filters: encodedFilters,
      kuery: 'user_agent.name : "Chrome"',
    });

    expect(result).toBe(REPORT);
    expect(mockedReport).toHaveBeenCalledWith(
      expect.objectContaining({
        serviceName: 'shop',
        start: Date.parse(START),
        end: Date.parse(END),
        environment: 'production',
        filters: { device: [{ value: 'Mobile', exclude: false }] },
        kuery: expect.objectContaining({ bool: expect.anything() }),
        includeFilterOptions: true,
        esClient: expect.anything(),
      })
    );
  });

  it('answers with the scorecard as a PDF', async () => {
    await runHandler(APPLICATION_SCORECARD_PDF_ENDPOINT, { start: START, end: END });

    expect(ok).toHaveBeenCalledWith({
      body: expect.any(Buffer),
      headers: expect.objectContaining({ 'content-type': 'application/pdf' }),
    });
    const { body } = ok.mock.calls[0][0] as { body: Buffer };
    expect(body.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('writes the days of the periods in the PDF in the time zone of the request', async () => {
    mockedReport.mockResolvedValue({
      ...REPORT,
      // Midnight in New York is 05:00 UTC.
      period: { start: Date.UTC(2026, 10, 9, 5), end: Date.UTC(2026, 10, 16, 5) },
    });

    await runHandler(APPLICATION_SCORECARD_PDF_ENDPOINT, {
      start: START,
      end: END,
      timeZone: 'America/New_York',
    });

    const { body } = ok.mock.calls[0][0] as { body: Buffer };
    expect(await contentOfPage(body, 0)).toContain(
      asDrawn('Period: 2026-11-09 - 2026-11-15 (America/New_York)')
    );
  });

  it('names the PDF by the application and the day', async () => {
    await runHandler(APPLICATION_SCORECARD_PDF_ENDPOINT, { start: START, end: END });

    expect(ok).toHaveBeenCalledWith({
      body: expect.any(Buffer),
      headers: expect.objectContaining({
        'content-disposition':
          'attachment; filename="digital-experience-scorecard-shop-2021-01-18.pdf"',
      }),
    });
  });
});
