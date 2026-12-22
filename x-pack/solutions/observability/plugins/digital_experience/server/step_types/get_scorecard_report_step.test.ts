/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES, resolveIndices } from '../../common/indices';
import { ENVIRONMENT_ALL_VALUE } from '@kbn/apm-types';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type { AuthorizationServiceSetup } from '@kbn/security-plugin-types-server';
import { ExecutionError } from '@kbn/workflows/server';
import {
  encodeOverviewFilters,
  parseOverviewFiltersParam,
} from '../../common/overview_filters_param';
import type { ScorecardReport } from '../../common/types/scorecard';
import { createDigitalExperienceTracedEsClient } from '../lib/create_digital_experience_traced_es_client';
import { getScorecardReport } from '../lib/report/get_scorecard_report';
import { getScorecardReportStepDefinition } from './get_scorecard_report_step';

jest.mock('../lib/create_digital_experience_traced_es_client');
jest.mock('../lib/report/get_scorecard_report');

const getSearchContextMock = jest.fn();
const createTracedEsClientMock = jest.mocked(createDigitalExperienceTracedEsClient);
const getScorecardReportMock = jest.mocked(getScorecardReport);

const REPORT: ScorecardReport = {
  serviceName: 'shop',
  environments: [],
  period: { start: Date.UTC(2026, 10, 17), end: Date.UTC(2026, 10, 20) },
  previousPeriod: { start: Date.UTC(2026, 10, 14), end: Date.UTC(2026, 10, 17) },
  baselinePeriod: { start: Date.UTC(2026, 10, 5), end: Date.UTC(2026, 10, 17) },
  coreWebVitals: {
    current: { status: 'notAssessed', failing: [] },
    previous: { status: 'notAssessed', failing: [] },
  },
  generatedAt: 3,
  worstPages: [],
  sections: [],
};

const scopedEsClient = { search: jest.fn() };
const tracedEsClient = { search: jest.fn() };
const request = {};
const checkPrivileges = jest.fn();
const authz = {
  mode: { useRbacForRequest: jest.fn() },
  actions: { api: { get: (name: string) => `api:${name}` } },
  checkPrivilegesDynamicallyWithRequest: jest.fn(() => checkPrivileges),
};
// Mid-day UTC so snapping to full days ending yesterday differs from rolling now.
const NOW = Date.UTC(2026, 10, 20, 15, 30);
const summaries = { from: 0, summarizedFrom: 0, until: NOW, lagThresholdMs: 300000 };

const run = async (
  input: {
    service_name: string;
    environment?: string;
    filters?: string;
    kuery?: string;
    lookback_days?: number;
    only_on_regression?: boolean;
    time_zone?: string;
  } = {
    service_name: 'shop',
    lookback_days: 7,
  },
  options: {
    kibanaUrl?: string;
    spaceId?: string;
    workflowId?: string;
    triggeredBy?: 'manual' | 'scheduled';
  } = {}
) => {
  const abortSignal = new AbortController().signal;
  const coreLogger = loggingSystemMock.createLogger();
  const definition = getScorecardReportStepDefinition(
    coreLogger,
    async () => authz as unknown as AuthorizationServiceSetup,
    getSearchContextMock
  );
  const result = await definition.handler({
    input,
    contextManager: {
      getContext: () => ({
        kibanaUrl: options.kibanaUrl,
        workflow:
          options.spaceId || options.workflowId
            ? { spaceId: options.spaceId, id: options.workflowId }
            : undefined,
        execution: options.triggeredBy ? { triggeredBy: options.triggeredBy } : undefined,
      }),
      getScopedEsClient: () => scopedEsClient,
      getFakeRequest: () => ({ ...request, spaceId: options.spaceId }),
    },
    abortSignal,
    logger: loggingSystemMock.createLogger(),
  } as unknown as Parameters<typeof definition.handler>[0]);
  return { result, abortSignal, coreLogger };
};

describe('digital-experience.getScorecardReport', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers().setSystemTime(NOW);
    createTracedEsClientMock.mockReturnValue(
      tracedEsClient as unknown as ReturnType<typeof createDigitalExperienceTracedEsClient>
    );
    getScorecardReportMock.mockResolvedValue(REPORT);
    getSearchContextMock.mockResolvedValue({ indices: LOCAL_INDICES, summaries });
    authz.mode.useRbacForRequest.mockReturnValue(true);
    checkPrivileges.mockResolvedValue({ hasAllRequested: true });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('reports on full days ending yesterday, as the workflow’s user', async () => {
    const { result, abortSignal, coreLogger } = await run({
      service_name: 'shop',
      environment: 'production',
      lookback_days: 3,
    });

    expect(createTracedEsClientMock).toHaveBeenCalledWith({
      client: scopedEsClient,
      logger: coreLogger,
      abortSignal,
    });
    expect(getScorecardReportMock).toHaveBeenCalledWith({
      esClient: tracedEsClient,
      indices: LOCAL_INDICES,
      summaries,
      signal: abortSignal,
      serviceName: 'shop',
      environment: 'production',
      start: Date.UTC(2026, 10, 17, 0, 0),
      end: Date.UTC(2026, 10, 20, 0, 0),
    });
    expect(result).toEqual({
      output: {
        report: REPORT,
        summary: expect.stringContaining('scorecard: shop'),
        slack_summary: expect.stringContaining('*Digital Experience scorecard: shop*'),
        teams_summary: expect.stringContaining('**Digital Experience scorecard: shop**'),
        // Without a Kibana URL there is nothing to link to.
        links: { pages: {} },
        has_regression: false,
        should_send: true,
      },
    });
  });

  it("reads the indices of the workflow's space, remote clusters included", async () => {
    const indices = resolveIndices(['eu-west']);
    getSearchContextMock.mockResolvedValue({ indices });

    await run({ service_name: 'shop', lookback_days: 3 }, { spaceId: 'eu' });

    expect(getSearchContextMock).toHaveBeenCalledWith({ spaceId: 'eu' });
    expect(getScorecardReportMock).toHaveBeenCalledWith(expect.objectContaining({ indices }));
    expect(createTracedEsClientMock).toHaveBeenCalledWith(
      expect.objectContaining({ client: scopedEsClient })
    );
  });

  it("searches with the client routed to the space's projects under cross-project search", async () => {
    const routedClient = { id: 'routed' };
    getSearchContextMock.mockResolvedValue({ indices: LOCAL_INDICES, esClient: routedClient });

    await run({ service_name: 'shop', lookback_days: 3 }, { spaceId: 'eu' });

    expect(createTracedEsClientMock).toHaveBeenCalledWith(
      expect.objectContaining({ client: routedClient })
    );
    expect(createTracedEsClientMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ client: scopedEsClient })
    );
  });

  it('snaps day boundaries in the requested time zone', async () => {
    // 2026-11-20 02:30 UTC is still 2026-11-19 21:30 in America/New_York (UTC-5).
    jest.setSystemTime(Date.UTC(2026, 10, 20, 2, 30));

    await run({
      service_name: 'shop',
      lookback_days: 7,
      time_zone: 'America/New_York',
    });

    expect(getScorecardReportMock).toHaveBeenCalledWith(
      expect.objectContaining({
        start: Date.UTC(2026, 10, 12, 5, 0),
        end: Date.UTC(2026, 10, 19, 5, 0),
      })
    );
  });

  it('treats ENVIRONMENT_ALL as all environments', async () => {
    await run({ service_name: 'shop', environment: ENVIRONMENT_ALL_VALUE });

    expect(getScorecardReportMock).toHaveBeenCalledWith(
      expect.objectContaining({ environment: undefined })
    );
  });

  it('fails with the message of a search error', async () => {
    getScorecardReportMock.mockRejectedValue(new Error('no such index'));

    const { result } = await run();

    expect(result).toEqual({ error: new Error('no such index') });
  });

  it('uses the default lookback when none is given', async () => {
    await run({ service_name: 'shop' });

    expect(getScorecardReportMock).toHaveBeenCalledWith(
      expect.objectContaining({
        start: Date.UTC(2026, 10, 13, 0, 0),
        end: Date.UTC(2026, 10, 20, 0, 0),
      })
    );
  });

  it('rejects a rendered input out of bounds with ValidationError', async () => {
    const { result } = await run({ service_name: 'shop', lookback_days: 365 });

    expect(result.error).toBeInstanceOf(ExecutionError);
    expect((result.error as ExecutionError).type).toBe('ValidationError');
    expect(getScorecardReportMock).not.toHaveBeenCalled();
  });

  it('rejects an unknown time zone with ValidationError', async () => {
    const { result } = await run({ service_name: 'shop', time_zone: 'Mars/Olympus_Mons' });

    expect(result.error).toBeInstanceOf(ExecutionError);
    expect((result.error as ExecutionError).type).toBe('ValidationError');
    expect(getScorecardReportMock).not.toHaveBeenCalled();
  });

  it('requires the privileges of the scorecard route', async () => {
    await run();

    expect(checkPrivileges).toHaveBeenCalledWith({
      kibana: ['api:read_digital_experience', 'api:apm'],
    });
  });

  it('refuses a user without them with PermissionError', async () => {
    checkPrivileges.mockResolvedValue({ hasAllRequested: false });

    const { result } = await run();

    expect(result.error).toBeInstanceOf(ExecutionError);
    expect((result.error as ExecutionError).type).toBe('PermissionError');
    expect(getScorecardReportMock).not.toHaveBeenCalled();
  });

  it('does not check privileges without RBAC', async () => {
    authz.mode.useRbacForRequest.mockReturnValue(false);

    await run();

    expect(checkPrivileges).not.toHaveBeenCalled();
    expect(getScorecardReportMock).toHaveBeenCalled();
  });

  it('links to the scorecard in Kibana using the workflow context URL and space', async () => {
    getScorecardReportMock.mockResolvedValue({ ...REPORT, environment: 'production' });

    const { result } = await run(
      { service_name: 'shop', environment: 'production', lookback_days: 3 },
      { kibanaUrl: 'https://kibana.example.com/', spaceId: 'ops' }
    );

    expect(result.output?.summary).toContain(
      '[View full scorecard in Kibana](https://kibana.example.com/s/ops/app/digital_experience/shop/reports/scorecard?environment=production&rangeFrom=2026-11-17T00%3A00%3A00.000Z&rangeTo=2026-11-20T00%3A00%3A00.000Z&source=otel)'
    );
  });

  it('links to the scorecard in the Slack and Teams messages as well', async () => {
    const { result } = await run(
      { service_name: 'shop', lookback_days: 3 },
      { kibanaUrl: 'https://kibana.example.com', spaceId: 'ops' }
    );
    const url =
      'https://kibana.example.com/s/ops/app/digital_experience/shop/reports/scorecard?rangeFrom=2026-11-17T00%3A00%3A00.000Z&rangeTo=2026-11-20T00%3A00%3A00.000Z&source=otel';

    expect(result.output?.slack_summary).toContain(`<${url}|View full scorecard in Kibana>`);
    expect(result.output?.teams_summary).toContain(`[View full scorecard in Kibana](${url})`);
  });

  it('keeps a link too long for the PDF in the summaries, and leaves it out of the PDF links', async () => {
    const { result } = await run(
      {
        service_name: 'shop',
        kuery: `user_agent.name : "${'%'.repeat(1900)}"`,
        lookback_days: 3,
      },
      { kibanaUrl: 'https://kibana.example.com', spaceId: 'ops' }
    );

    expect(result.output?.summary).toContain('[View full scorecard in Kibana](https://');
    expect(result.output?.slack_summary).toContain('View full scorecard in Kibana>');
    expect(result.output?.teams_summary).toContain('[View full scorecard in Kibana](https://');
    expect(result.output?.links).toEqual({ pages: {} });
  });

  it('omits the space prefix in the Kibana link for the default space', async () => {
    const { result } = await run(
      { service_name: 'shop', lookback_days: 3 },
      { kibanaUrl: 'https://kibana.example.com', spaceId: 'default' }
    );

    expect(result.output?.summary).toContain(
      '[View full scorecard in Kibana](https://kibana.example.com/app/digital_experience/shop/reports/scorecard?rangeFrom=2026-11-17T00%3A00%3A00.000Z&rangeTo=2026-11-20T00%3A00%3A00.000Z&source=otel)'
    );
  });

  it('passes filters and kuery to getScorecardReport, summary, and Kibana link', async () => {
    const encodedFilters = encodeOverviewFilters({
      device: [{ value: 'Mobile', exclude: false }],
    });
    const { result } = await run(
      {
        service_name: 'shop',
        filters: encodedFilters,
        kuery: 'user_agent.name : "Chrome"',
        lookback_days: 3,
      },
      { kibanaUrl: 'https://kibana.example.com', spaceId: 'default' }
    );

    expect(getScorecardReportMock).toHaveBeenCalledWith(
      expect.objectContaining({
        filters: { device: [{ value: 'Mobile', exclude: false }] },
        kuery: expect.objectContaining({ bool: expect.anything() }),
      })
    );
    expect(result.output?.summary).toContain(
      'Filters: Device: Mobile · KQL: user_agent.name : "Chrome"'
    );
    expect(result.output?.summary).toContain('filters=');
    expect(result.output?.summary).toContain('kuery=');
  });

  it('links each worst page to the scorecard of that page, keeping the filters and the kuery', async () => {
    getScorecardReportMock.mockResolvedValue({
      ...REPORT,
      worstPages: [
        {
          page: '/products/{slug}',
          pageLoads: 40,
          lcpP75Ms: 4000,
          inpP75Ms: 100,
          clsP75: 0.01,
          failing: ['lcp'],
          jsErrors: null,
        },
      ],
    });
    const encodedFilters = encodeOverviewFilters({
      device: [{ value: 'Mobile', exclude: false }],
    });

    const { result } = await run(
      {
        service_name: 'shop',
        filters: encodedFilters,
        kuery: 'user_agent.name : "Chrome"',
        lookback_days: 3,
      },
      { kibanaUrl: 'https://kibana.example.com', spaceId: 'ops' }
    );

    const row = (result.output?.summary ?? '')
      .split('\n')
      .find((line) => line.startsWith('| [`/products/{slug}`]'));
    const link = row?.match(/\]\((.+?)\)/)?.[1] ?? '';
    const url = new URL(link);
    expect(url.pathname).toBe('/s/ops/app/digital_experience/shop/reports/scorecard');
    // The scorecard is of EDOT Browser data: without the source the app would open a classic page.
    expect(url.searchParams.get('source')).toBe('otel');
    expect(url.searchParams.get('kuery')).toBe('user_agent.name : "Chrome"');
    expect(parseOverviewFiltersParam(url.searchParams.get('filters') ?? '')).toEqual({
      filters: {
        device: [{ value: 'Mobile', exclude: false }],
        pageUrl: [{ value: '/products/{slug}', exclude: false }],
      },
    });
    // The PDF step takes the same links as the email, so a PDF links where the email does.
    expect(result.output?.links.pages).toEqual({ '/products/{slug}': link });
    expect(result.output?.links.report).toContain(
      '/s/ops/app/digital_experience/shop/reports/scorecard'
    );
    expect(result.output?.links.report).not.toContain(encodeURIComponent('/products/{slug}'));
  });

  it('rejects invalid filters or KQL with ValidationError', async () => {
    const badFilters = await run({ service_name: 'shop', filters: 'not-valid-rison' });
    expect(badFilters.result.error).toBeInstanceOf(ExecutionError);
    expect((badFilters.result.error as ExecutionError).type).toBe('ValidationError');

    const badKuery = await run({ service_name: 'shop', kuery: 'browser.* : "Chrome"' });
    expect(badKuery.result.error).toBeInstanceOf(ExecutionError);
    expect((badKuery.result.error as ExecutionError).type).toBe('ValidationError');
    expect(getScorecardReportMock).not.toHaveBeenCalled();
  });
  describe('sending only on a regression', () => {
    const WORSE = {
      ...REPORT,
      sections: [
        {
          id: 'traffic' as const,
          title: 'Traffic',
          measures: [
            {
              id: 'js_errors',
              label: 'JavaScript errors',
              unit: 'count' as const,
              value: 9,
              previous: 3,
              change: 2,
              changeUnit: 'relative' as const,
              direction: 'worse' as const,
              baseline: null,
              baselineChange: null,
              sampleCount: null,
              rating: null,
              ratings: null,
            },
          ],
        },
      ],
    };

    it('delivers every report unless asked to send only on a regression', async () => {
      const { result } = await run({ service_name: 'shop' }, { triggeredBy: 'scheduled' });

      expect(result.output).toMatchObject({ has_regression: false, should_send: true });
    });

    it('holds back a scheduled report in which nothing got worse', async () => {
      const { result } = await run(
        { service_name: 'shop', only_on_regression: true },
        { triggeredBy: 'scheduled' }
      );

      expect(result.output).toMatchObject({ has_regression: false, should_send: false });
    });

    it('delivers a scheduled report in which something got worse', async () => {
      getScorecardReportMock.mockResolvedValue(WORSE);

      const { result } = await run(
        { service_name: 'shop', only_on_regression: true },
        { triggeredBy: 'scheduled' }
      );

      expect(result.output).toMatchObject({ has_regression: true, should_send: true });
    });

    it('always delivers a report that was run by hand', async () => {
      const { result } = await run(
        { service_name: 'shop', only_on_regression: true },
        { triggeredBy: 'manual' }
      );

      expect(result.output).toMatchObject({ has_regression: false, should_send: true });
    });
  });

  describe('the link to customize the scheduled report', () => {
    const SCHEDULE_ID = 'system-digital-experience-scorecard-report-0b1e2c3d';
    const manageUrl =
      'https://kibana.example.com/s/ops/app/digital_experience/shop/reports?schedule=system-digital-experience-scorecard-report-0b1e2c3d&source=otel';

    it('ends the email, Slack and Teams messages of a scheduled report', async () => {
      const { result } = await run(
        { service_name: 'shop' },
        { kibanaUrl: 'https://kibana.example.com', spaceId: 'ops', workflowId: SCHEDULE_ID }
      );

      expect(result.output?.summary).toContain(`[Customize or stop this report](${manageUrl})`);
      expect(result.output?.slack_summary).toContain(
        `<${manageUrl}|Customize or stop this report>`
      );
      expect(result.output?.teams_summary).toContain(
        `[Customize or stop this report](${manageUrl})`
      );
    });

    it('is left out of a workflow cloned from a report, which has a schedule of its own to find', async () => {
      const { result } = await run(
        { service_name: 'shop' },
        { kibanaUrl: 'https://kibana.example.com', spaceId: 'ops', workflowId: 'workflow-123' }
      );

      expect(result.output?.summary).not.toContain('Customize or stop this report');
      expect(result.output?.slack_summary).not.toContain('Customize or stop this report');
    });

    it('is left out without a Kibana URL', async () => {
      const { result } = await run({ service_name: 'shop' }, { workflowId: SCHEDULE_ID });

      expect(result.output?.summary).not.toContain('Customize or stop this report');
    });
  });
});
