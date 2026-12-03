/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { CoreSetup, IRouter, RequestHandler } from '@kbn/core/server';
import { httpServerMock } from '@kbn/core/server/mocks';

import { API_BASE, DASHBOARD_FRAME, MAX_GRID_WIDTH, PAGE_WIDTH } from '../common';
import type { IsomerDashboardsStartDeps } from './types';
import { registerRoutes } from './routes';

const setup = (errors: Array<{ path: string; message: string }> = []) => {
  const handlers = new Map<string, RequestHandler>();
  const router = {
    post: jest.fn(({ path }, handler) => handlers.set(path, handler)),
  } as unknown as IRouter;
  const drawing = {
    runtime: { validate: jest.fn(() => ({ errors })) },
    drawPng: jest.fn(async () => Buffer.from('png')),
    drawPdf: jest.fn(async () => Buffer.from('pdf')),
  };
  const core = {
    getStartServices: async () => [{}, { isomer: { getDrawing: async () => drawing } }],
    http: { resources: { register: jest.fn() } },
  } as unknown as CoreSetup<IsomerDashboardsStartDeps>;
  registerRoutes(router, core);
  const draw = async (body: Record<string, unknown>) => {
    const response = httpServerMock.createResponseFactory();
    const request = httpServerMock.createKibanaRequest({ body });
    await handlers.get(`${API_BASE}/draw`)!({} as never, request, response);
    return response;
  };
  return { drawing, draw };
};

const composition = { type: 'view', body: [{ type: 'grid', panels: [] }] };

describe('the draw route', () => {
  it('refuses a composition the runtime finds invalid, drawing nothing', async () => {
    const { drawing, draw } = setup([{ path: 'body.0', message: 'unknown primitive' }]);
    const response = await draw({ composition, format: 'png' });
    expect(response.badRequest).toHaveBeenCalledWith({
      body: { message: 'Invalid composition: body.0: unknown primitive' },
    });
    expect(drawing.drawPng).not.toHaveBeenCalled();
  });

  it('draws the kept composition as a PNG and a PDF on the same page', async () => {
    const { drawing, draw } = setup();
    await draw({ composition, format: 'png' });
    const pdf = await draw({ composition, format: 'pdf', title: 'Logs' });

    const [pngComposition, pngOptions] = drawing.drawPng.mock.calls[0] as unknown as [
      unknown,
      Record<string, unknown>
    ];
    const [pdfComposition, pdfOptions] = drawing.drawPdf.mock.calls[0] as unknown as [
      unknown,
      Record<string, unknown>
    ];
    expect(pngComposition).toEqual(composition);
    expect(pdfComposition).toEqual(composition);
    expect(pngOptions).toEqual({ frame: DASHBOARD_FRAME, width: PAGE_WIDTH, scale: 2 });
    expect(pdfOptions).toEqual({
      frame: DASHBOARD_FRAME,
      width: PAGE_WIDTH,
      metadata: { title: 'Logs', creator: 'Kibana (Isomer)' },
    });
    expect(pdf.ok).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: expect.objectContaining({ 'content-type': 'application/pdf' }),
      })
    );
  });

  it('draws the page as wide as the screen the composition was made for, within its bounds', async () => {
    const { drawing, draw } = setup();
    await draw({ composition, format: 'png', screenWidth: 1248 });
    await draw({ composition, format: 'pdf', screenWidth: 2400 });
    await draw({ composition, format: 'png', screenWidth: 600 });

    const widths = [
      ...drawing.drawPng.mock.calls,
      ...drawing.drawPdf.mock.calls,
    ].map((call) => (call as unknown as [unknown, { width: number }])[1].width);
    // The grid is the screen's width; the card pads it by 24 px either side.
    expect(widths).toEqual([1248 + 48, PAGE_WIDTH, MAX_GRID_WIDTH + 48]);
  });
});

describe('the composition route’s time zone', () => {
  const LOGS = 'edf84fe0-e1a0-11e7-b6d5-4dc382ef7f5b';
  const fixture = readFileSync(
    join(
      __dirname,
      '../../../../packages/shared/isomer/isomer-lowering/fixtures/web_logs_sample.ndjson'
    ),
    'utf8'
  );

  const setupComposition = (settings: Record<string, unknown>) => {
    const routes = new Map<
      string,
      { validate: { body: { validate: (body: unknown) => unknown } } }
    >();
    const handlers = new Map<string, RequestHandler>();
    const router = {
      post: jest.fn((config, handler) => {
        routes.set(config.path, config);
        handlers.set(config.path, handler);
      }),
    } as unknown as IRouter;
    const drawing = { runtime: { validate: jest.fn(() => ({ errors: [] })) } };
    const core = {
      getStartServices: async () => [
        {},
        {
          isomer: { getDrawing: async () => drawing, getEms: () => undefined },
          dataViews: { dataViewsServiceFactory: async () => ({ get: async () => undefined }) },
        },
      ],
      http: { resources: { register: jest.fn() }, basePath: { get: () => '' } },
    } as unknown as CoreSetup<IsomerDashboardsStartDeps>;
    registerRoutes(router, core);
    const queries: Array<Record<string, unknown>> = [];
    const context = {
      core: Promise.resolve({
        savedObjects: {
          client: {},
          getExporter: () => ({
            exportByObjects: async () =>
              fixture
                .trim()
                .split('\n')
                .map((line) => JSON.parse(line)),
          }),
        },
        elasticsearch: {
          client: {
            asCurrentUser: {
              esql: {
                query: jest.fn(async (request: Record<string, unknown>) => {
                  queries.push(request);
                  return { columns: [], values: [] };
                }),
              },
              search: async () => ({ hits: { hits: [] }, aggregations: {} }),
            },
          },
        },
        uiSettings: { client: { get: async (key: string) => settings[key] } },
      }),
    };
    const path = `${API_BASE}/{id}/composition`;
    const post = async (body: Record<string, unknown>) => {
      const response = httpServerMock.createResponseFactory();
      const request = httpServerMock.createKibanaRequest({ params: { id: LOGS }, body });
      await handlers.get(path)!(context as never, request, response);
      return response;
    };
    return { body: routes.get(path)!.validate.body, post, queries };
  };

  const defaults = {
    'dateFormat:tz': 'Browser',
    'histogram:barTarget': 50,
    'histogram:maxBars': 1000,
    'query:queryString:options': {},
  };

  it('refuses a zone that is not an IANA name', () => {
    const { body } = setupComposition(defaults);
    expect(() => body.validate({ timeZone: 'Mars/Olympus_Mons' })).toThrow(/unknown time zone/);
    expect(() => body.validate({ timeZone: 'america/new_york' })).toThrow(/unknown time zone/);
    expect(body.validate({ timeZone: 'America/New_York' })).toEqual({
      timeZone: 'America/New_York',
    });
  });

  it.each([
    ['the requested zone', { timeZone: 'America/New_York' }, defaults, 'America/New_York'],
    ['dateFormat:tz', {}, { ...defaults, 'dateFormat:tz': 'Europe/Berlin' }, 'Europe/Berlin'],
    ['UTC for Browser', {}, defaults, 'UTC'],
  ])('runs every ES|QL query in %s', async (_name, request, settings, zone) => {
    const { post, queries } = setupComposition(settings);
    const response = await post({ timeRange: { from: 'now-7d', to: 'now' }, ...request });
    expect(response.ok).toHaveBeenCalled();
    expect(queries.length).toBeGreaterThan(0);
    expect(new Set(queries.map(({ time_zone: timeZone }) => timeZone))).toEqual(new Set([zone]));
  });

  it('sizes auto date histograms by histogram:barTarget', async () => {
    const { post, queries } = setupComposition({ ...defaults, 'histogram:barTarget': 100 });
    await post({ timeRange: { from: 'now-7d', to: 'now' } });
    const spans = queries.flatMap(({ query }) =>
      [...String(query).matchAll(/BUCKET\(timestamp, (\w+)\)/g)].map(([, span]) => span)
    );
    expect(spans.length).toBeGreaterThan(0);
    expect(new Set(spans)).toEqual(new Set(['1h']));
  });
});
