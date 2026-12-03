/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import moment from 'moment-timezone';
import { schema, type TypeOf } from '@kbn/config-schema';
import type { CoreSetup, IRouter, KibanaRequest, RequestHandlerContext } from '@kbn/core/server';
import { convertDashboard, type EsqlResponse, type PinnedControl } from '@kbn/isomer-lowering';

import {
  API_BASE,
  DASHBOARD_FRAME,
  DRAW_MAX_BYTES,
  PAGE_WIDTH,
  SCREEN_WIDTH,
  VIEW_BASE,
  pageOf,
} from '../common';
import type { IsomerDashboardsStartDeps } from './types';
import { panelSize } from './panel_size';
import { toDashboardComposition } from './to_composition';

const params = schema.object({ id: schema.string({ minLength: 1, maxLength: 1000 }) });
const time = schema.string({ minLength: 1, maxLength: 100 });
// moment finds zones case-insensitively; Elasticsearch takes only the canonical spelling.
const isTimeZone = (name: string) => moment.tz.zone(name)?.name === name;
// The IANA zone Kibana showed the dashboard in; absent, `dateFormat:tz`.
const timeZone = schema.maybe(
  schema.string({
    maxLength: 100,
    validate: (name) => (isTimeZone(name) ? undefined : `unknown time zone [${name}]`),
  })
);

// The controls on screen, in the dashboard API's as-code shape; the lowering reads only what Kibana's controls do.
const MAX_CONTROLS = 100;
const controlSchema = schema.object(
  {
    id: schema.string({ minLength: 1, maxLength: 200 }),
    type: schema.string({ minLength: 1, maxLength: 100 }),
    // Bounded by the route's body limit; the lowering reads only the keys Kibana's controls define.
    config: schema.recordOf(schema.string({ maxLength: 100 }), schema.any()),
  },
  { unknowns: 'ignore' }
);
const controlsSchema = schema.maybe(schema.arrayOf(controlSchema, { maxSize: MAX_CONTROLS }));

const pdfBody = schema.object({
  timeRange: schema.maybe(schema.object({ from: time, to: time })),
  // The on-screen dashboard grid's width, so maps draw the area Kibana showed.
  screenWidth: schema.maybe(schema.number(SCREEN_WIDTH)),
  controls: controlsSchema,
  timeZone,
});
// A composition from the composition route, gzipped by the flyout; DRAW_MAX_BYTES bounds it.
const drawBody = schema.object({
  composition: schema.recordOf(schema.string({ maxLength: 100 }), schema.any()),
  format: schema.oneOf([schema.literal('png'), schema.literal('pdf')]),
  title: schema.maybe(schema.string({ maxLength: 1000 })),
  // The screen width the composition was made for, so the page is as wide as its panels.
  screenWidth: schema.maybe(schema.number(SCREEN_WIDTH)),
});
const viewQuery = schema.object({
  from: schema.maybe(time),
  to: schema.maybe(time),
  // The on-screen controls as JSON, since a new tab can only send them in the URL.
  controls: schema.maybe(schema.string({ maxLength: 100_000 })),
  timeZone,
});

interface RenderRequest {
  id: string;
  timeRange?: { from: string; to: string };
  screenWidth?: number;
  controls?: PinnedControl[];
  timeZone?: string;
}

/** The view's `controls` URL parameter, held to the same schema as the PDF route's body. */
const parseControls = (json: string): PinnedControl[] =>
  controlsSchema.validate(JSON.parse(json)) as PinnedControl[];

// The view is the page at its drawn width; a narrower screen scales it down.
const VIEW_PADDING = 16;
// The page is drawn at its CSS width whatever its pixels, so the preview's sharpness comes from its scale.
const PREVIEW_SCALE = 2;

/** The page a composition made for `screenWidth` draws on. */
const pageOptions = (screenWidth?: number) => ({
  frame: DASHBOARD_FRAME,
  width: pageOf(screenWidth).width,
});

const escapeHtml = (text: string) =>
  text.replace(
    /[&<>"]/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]!)
  );

const fileName = (title: string) =>
  `${
    title
      .replace(/[^\w\- ]+/g, '')
      .trim()
      .replace(/\s+/g, '_') || 'dashboard'
  }.pdf`;

const notFound = (error: unknown) =>
  (error as { output?: { statusCode?: number } })?.output?.statusCode === 404 ||
  /not found|not exist/i.test(String((error as Error)?.message));

/** Registers the demo's routes: a dashboard as a PDF, and as an HTML view. */
export const registerRoutes = (
  router: IRouter,
  { getStartServices, http }: CoreSetup<IsomerDashboardsStartDeps>
) => {
  const prepare = async (
    context: RequestHandlerContext,
    request: KibanaRequest,
    { id, timeRange, screenWidth, controls, timeZone: requestedZone }: RenderRequest
  ) => {
    const [, { isomer, dataViews }] = await getStartServices();
    const drawing = await isomer.getDrawing();
    const ems = isomer.getEms();
    const core = await context.core;
    const exporter = core.savedObjects.getExporter(core.savedObjects.client);
    const stream = await exporter.exportByObjects({
      request,
      objects: [{ type: 'dashboard', id }],
      includeReferencesDeep: true,
      excludeExportDetails: true,
    });
    const lines: string[] = [];
    for await (const object of stream) {
      lines.push(JSON.stringify(object));
    }
    const es = core.elasticsearch.client.asCurrentUser;
    // Controls resolve their data view and field as Kibana's do, through the user's data views service.
    const views = await dataViews.dataViewsServiceFactory(core.savedObjects.client, es, request);
    const { uiSettings } = core;
    const [
      ignoreFilterIfFieldNotInIndex,
      allowLeadingWildcards,
      queryStringOptions,
      dateFormatTZ,
      barTarget,
      maxBars,
    ] = await Promise.all([
      uiSettings.client.get<boolean>('courier:ignoreFilterIfFieldNotInIndex'),
      uiSettings.client.get<boolean>('query:allowLeadingWildcards'),
      uiSettings.client.get<Record<string, unknown>>('query:queryString:options'),
      uiSettings.client.get<string>('dateFormat:tz'),
      uiSettings.client.get<number>('histogram:barTarget'),
      uiSettings.client.get<number>('histogram:maxBars'),
    ]);
    // A server has no browser zone, so `Browser` is UTC here, as Kibana's server-side searches have it.
    const timeZone =
      requestedZone ??
      (dateFormatTZ && dateFormatTZ !== 'Browser' && isTimeZone(dateFormatTZ)
        ? dateFormatTZ
        : 'UTC');
    const [hideTimeColumn, sampleSize, rowsPerPage] = await Promise.all([
      uiSettings.client.get<boolean>('doc_table:hideTimeColumn'),
      uiSettings.client.get<number>('discover:sampleSize'),
      uiSettings.client.get<number | string>('discover:sampleRowsPerPage'),
    ]);
    const converted = await convertDashboard({
      ndjson: lines.join('\n'),
      dashboardId: id,
      ...(timeRange ? { timeRange } : {}),
      ...(controls ? { controls } : {}),
      timeZone,
      histogram: { barTarget, maxBars },
      discover: {
        hideTimeColumn: Boolean(hideTimeColumn),
        ...(sampleSize ? { sampleSize } : {}),
        ...(Number(rowsPerPage) ? { rowsPerPage: Number(rowsPerPage) } : {}),
      },
      resolveField: async (dataViewId, fieldName) => {
        const dataView = await views.get(dataViewId).catch(() => undefined);
        const field = dataView?.getFieldByName(fieldName);
        return dataView && field ? { dataView, field } : undefined;
      },
      // Every panel's content is lowered at the box the grid draws it in.
      panelSize: panelSize(pageOf(screenWidth).gridWidth),
      ...(screenWidth ? { liveSize: panelSize(screenWidth) } : {}),
      esQueryConfig: {
        ignoreFilterIfFieldNotInIndex,
        allowLeadingWildcards,
        queryStringOptions: queryStringOptions as never,
        dateFormatTZ: timeZone,
      },
      executeEsql: async (query, options) => {
        const { columns, values } = await es.esql.query({
          query,
          ...(options?.filter ? { filter: options.filter } : {}),
          ...(options?.params?.length ? { params: options.params } : {}),
          ...(options?.timeZone ? { time_zone: options.timeZone } : {}),
        } as never);
        return { columns, values } as unknown as EsqlResponse;
      },
      search: (index, body) => es.search({ index, ...body }),
      // The drawing is light, so an auto-selected basemap is too.
      ...(ems ? { mapServices: ems } : {}),
    });
    const href = `${request.url.origin}${http.basePath.get(
      request
    )}/app/dashboards#/view/${encodeURIComponent(id)}`;
    const composition = toDashboardComposition(converted, {
      href,
      valid: (node) => {
        const [error] = drawing.runtime.validate({ type: 'view', body: [node] } as never).errors;
        return error ? `${error.path}: ${error.message}` : undefined;
      },
    });
    return { drawing, converted, composition };
  };

  router.post(
    {
      path: `${API_BASE}/{id}/composition`,
      security: {
        authz: {
          enabled: false,
          reason:
            'Reads the dashboard and runs its queries only through the requesting user’s scoped clients.',
        },
      },
      options: { access: 'internal' },
      validate: { params, body: pdfBody },
    },
    async (context, request, response) => {
      const { id } = request.params;
      const { timeRange, screenWidth, controls, timeZone: zone } = request.body as TypeOf<
        typeof pdfBody
      >;
      try {
        const { converted, composition } = await prepare(context, request, {
          id,
          ...(timeRange ? { timeRange } : {}),
          ...(screenWidth ? { screenWidth } : {}),
          ...(controls ? { controls: controls as PinnedControl[] } : {}),
          ...(zone ? { timeZone: zone } : {}),
        });
        // What the PDF draws: the composition, as `render_composition` takes it.
        return response.ok({
          body: { composition },
          headers: {
            'content-disposition': `attachment; filename="${fileName(converted.title).replace(
              /\.pdf$/,
              ''
            )}.isomer.json"`,
          },
        });
      } catch (error) {
        return notFound(error)
          ? response.notFound({ body: { message: `Dashboard ${id} not found` } })
          : response.customError({
              statusCode: 500,
              body: { message: String((error as Error)?.message ?? error) },
            });
      }
    }
  );

  router.post(
    {
      path: `${API_BASE}/{id}/pdf`,
      security: {
        authz: {
          enabled: false,
          reason:
            'Reads the dashboard and runs its queries only through the requesting user’s scoped clients.',
        },
      },
      options: { access: 'internal' },
      validate: { params, body: pdfBody },
    },
    async (context, request, response) => {
      const { id } = request.params;
      const { timeRange, screenWidth, controls, timeZone: zone } = request.body as TypeOf<
        typeof pdfBody
      >;
      try {
        const { drawing, converted, composition } = await prepare(context, request, {
          id,
          ...(timeRange ? { timeRange } : {}),
          ...(screenWidth ? { screenWidth } : {}),
          ...(controls ? { controls: controls as PinnedControl[] } : {}),
          ...(zone ? { timeZone: zone } : {}),
        });
        const pdf = await drawing.drawPdf(composition as never, {
          ...pageOptions(screenWidth),
          metadata: { title: converted.title, creator: 'Kibana (Isomer)' },
        });
        return response.ok({
          body: pdf,
          headers: {
            'content-type': 'application/pdf',
            'content-disposition': `attachment; filename="${fileName(converted.title)}"`,
          },
        });
      } catch (error) {
        return notFound(error)
          ? response.notFound({ body: { message: `Dashboard ${id} not found` } })
          : response.customError({
              statusCode: 500,
              body: { message: String((error as Error)?.message ?? error) },
            });
      }
    }
  );

  // Draws a composition the composition route made, so the PDF is the page the flyout previewed. It reads
  // nothing: the composition carries its data, and the drawing fetches no resource.
  router.post(
    {
      path: `${API_BASE}/draw`,
      security: {
        authz: { enabled: false, reason: 'Draws the posted composition; reads no data.' },
      },
      options: { access: 'internal', body: { maxBytes: DRAW_MAX_BYTES } },
      validate: { body: drawBody },
    },
    async (_context, request, response) => {
      const { composition, format, title, screenWidth } = request.body as TypeOf<typeof drawBody>;
      const [, { isomer }] = await getStartServices();
      try {
        const drawing = await isomer.getDrawing();
        const [error] = drawing.runtime.validate(composition as never).errors;
        if (error) {
          return response.badRequest({
            body: { message: `Invalid composition: ${error.path}: ${error.message}` },
          });
        }
        if (format === 'png') {
          return response.ok({
            body: await drawing.drawPng(composition as never, {
              ...pageOptions(screenWidth),
              scale: PREVIEW_SCALE,
            }),
            headers: { 'content-type': 'image/png' },
          });
        }
        return response.ok({
          body: await drawing.drawPdf(composition as never, {
            ...pageOptions(screenWidth),
            metadata: { title: title ?? 'Dashboard', creator: 'Kibana (Isomer)' },
          }),
          headers: {
            'content-type': 'application/pdf',
            'content-disposition': `attachment; filename="${fileName(title ?? '')}"`,
          },
        });
      } catch (error) {
        return response.customError({
          statusCode: 500,
          body: { message: String((error as Error)?.message ?? error) },
        });
      }
    }
  );

  // A page a browser opens in a tab: it can't send `x-elastic-internal-origin`, so it isn't an internal route.
  http.resources.register(
    {
      path: `${VIEW_BASE}/{id}/view`,
      security: {
        authz: {
          enabled: false,
          reason:
            'Reads the dashboard and runs its queries only through the requesting user’s scoped clients.',
        },
      },
      validate: { params, query: viewQuery },
    },
    async (context, request, response) => {
      const { id } = request.params;
      const { from, to, controls, timeZone: zone } = request.query as TypeOf<typeof viewQuery>;
      try {
        const { drawing, converted, composition } = await prepare(context, request, {
          id,
          ...(from && to ? { timeRange: { from, to } } : {}),
          ...(controls ? { controls: parseControls(controls) } : {}),
          ...(zone ? { timeZone: zone } : {}),
        });
        const html = await drawing.drawHtml(composition as never);
        return response.renderHtml({
          body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=${
            PAGE_WIDTH + 2 * VIEW_PADDING
          }"><title>${escapeHtml(
            converted.title
          )}</title></head><body style="margin:0 auto;padding:${VIEW_PADDING}px;width:${PAGE_WIDTH}px;background:#fff">${html}</body></html>`,
        });
      } catch (error) {
        return notFound(error)
          ? response.notFound({ body: { message: `Dashboard ${id} not found` } })
          : response.customError({
              statusCode: 500,
              body: { message: String((error as Error)?.message ?? error) },
            });
      }
    }
  );
};
