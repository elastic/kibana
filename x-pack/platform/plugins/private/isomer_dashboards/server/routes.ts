/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema, type TypeOf } from '@kbn/config-schema';
import type { CoreSetup, IRouter, KibanaRequest, RequestHandlerContext } from '@kbn/core/server';
import { convertDashboard, type EsqlResponse } from '@kbn/isomer-lowering';

import { API_BASE, PAGE_WIDTH } from '../common';
import type { IsomerDashboardsStartDeps } from './types';
import { toDashboardComposition } from './to_composition';

const params = schema.object({ id: schema.string({ minLength: 1, maxLength: 1000 }) });
const time = schema.string({ minLength: 1, maxLength: 100 });

const pdfBody = schema.object({
  timeRange: schema.maybe(schema.object({ from: time, to: time })),
});
const viewQuery = schema.object({ from: schema.maybe(time), to: schema.maybe(time) });

interface RenderRequest {
  id: string;
  timeRange?: { from: string; to: string };
}

// The view is the page at its drawn width; a narrower screen scales it down.
const VIEW_PADDING = 16;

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
    { id, timeRange }: RenderRequest
  ) => {
    const [, { isomer }] = await getStartServices();
    const drawing = await isomer.getDrawing();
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
    const converted = await convertDashboard({
      ndjson: lines.join('\n'),
      dashboardId: id,
      ...(timeRange ? { timeRange } : {}),
      executeEsql: async (query) => {
        const { columns, values } = await es.esql.query({ query });
        return { columns, values } as unknown as EsqlResponse;
      },
      search: (index, body) => es.search({ index, ...body }),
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
      const { timeRange } = request.body as TypeOf<typeof pdfBody>;
      try {
        const { drawing, converted, composition } = await prepare(context, request, {
          id,
          ...(timeRange ? { timeRange } : {}),
        });
        const pdf = await drawing.drawPdf(composition as never, {
          width: PAGE_WIDTH,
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

  router.get(
    {
      path: `${API_BASE}/{id}/view`,
      security: {
        authz: {
          enabled: false,
          reason:
            'Reads the dashboard and runs its queries only through the requesting user’s scoped clients.',
        },
      },
      options: { access: 'internal' },
      validate: { params, query: viewQuery },
    },
    async (context, request, response) => {
      const { id } = request.params;
      const { from, to } = request.query as TypeOf<typeof viewQuery>;
      try {
        const { drawing, converted, composition } = await prepare(context, request, {
          id,
          ...(from && to ? { timeRange: { from, to } } : {}),
        });
        const html = await drawing.drawHtml(composition as never);
        return response.ok({
          body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=${
            PAGE_WIDTH + 2 * VIEW_PADDING
          }"><title>${escapeHtml(
            converted.title
          )}</title></head><body style="margin:0 auto;padding:${VIEW_PADDING}px;width:${PAGE_WIDTH}px;background:#fff">${html}</body></html>`,
          headers: { 'content-type': 'text/html; charset=utf-8' },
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
