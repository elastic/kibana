/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { SOURCE_INFO_ROUTE } from '@kbn/esql-types';
import { clearESQLSourceInfoCache } from '@kbn/esql-utils';
import { EsqlSource } from '@kbn/data-source';
import type { DiscoverServices } from '../../../build_services';
import { resolveEsqlSource } from './resolve_esql_source';

describe('resolveEsqlSource', () => {
  beforeEach(() => {
    EsqlSource.clearCache();
    clearESQLSourceInfoCache();
  });

  const setup = (sourceInfo: Record<string, unknown>) => {
    const http = { post: jest.fn(async () => sourceInfo) };
    const dataViews = {
      create: jest.fn(async (spec: { id: string; fields: Record<string, unknown> }) => ({
        id: spec.id,
        fields: { getByName: (name: string) => spec.fields[name] },
      })),
      clearInstanceCache: jest.fn(),
    };
    const services = {
      http,
      dataViews,
      dataSourceService: { registerEsqlSource: jest.fn(), unregisterEsqlSource: jest.fn() },
      data: {
        query: { timefilter: { timefilter: { getTime: () => ({ from: 'now-15m', to: 'now' }) } } },
      },
    } as unknown as DiscoverServices;
    const posted = () =>
      http.post.mock.calls.map(([path, options]: unknown[]) => ({
        path,
        body: JSON.parse((options as { body: string }).body),
      }));
    return { services, dataViews, posted };
  };

  it('needs one request for the schema, the time field and the fields to filter on', async () => {
    const { services, dataViews, posted } = setup({
      columns: [{ name: 'count', esType: 'long' }],
      datasetColumns: [
        { name: '@timestamp', esType: 'date' },
        { name: 'message', esType: 'keyword' },
      ],
      timeField: '@timestamp',
    });

    const { esqlSource } = await resolveEsqlSource({
      esql: 'FROM logs-discover-pipeline-* | STATS count = COUNT(*)',
      services,
    });

    expect(posted()).toEqual([
      {
        path: SOURCE_INFO_ROUTE,
        body: expect.objectContaining({ includeTimeField: true, includeDataset: true }),
      },
    ]);
    expect(esqlSource.timeFieldName).toBe('@timestamp');
    expect(esqlSource.getColumns().map(({ name }) => name)).toEqual(['count']);
    expect(Object.keys(dataViews.create.mock.calls[0][0].fields)).toEqual([
      '@timestamp',
      'message',
    ]);
  });

  it('needs one request for a query that is its source command alone', async () => {
    const { services, dataViews, posted } = setup({
      columns: [
        { name: '@timestamp', esType: 'date' },
        { name: 'message', esType: 'keyword' },
      ],
      timeField: '@timestamp',
    });

    const { esqlSource } = await resolveEsqlSource({
      esql: 'FROM logs-discover-source-*',
      services,
    });

    expect(posted().map(({ path }) => path)).toEqual([SOURCE_INFO_ROUTE]);
    expect(esqlSource.timeFieldName).toBe('@timestamp');
    expect(Object.keys(dataViews.create.mock.calls[0][0].fields)).toEqual([
      '@timestamp',
      'message',
    ]);
  });

  it('requests the fields to filter on separately when the response does not have them', async () => {
    const { services, posted } = setup({
      columns: [{ name: 'count', esType: 'long' }],
      timeField: '@timestamp',
    });

    await resolveEsqlSource({
      esql: 'FROM logs-discover-fallback-* | STATS count = COUNT(*)',
      services,
    });

    expect(posted().map(({ body }) => body.query)).toEqual([
      'FROM logs-discover-fallback-* | STATS count = COUNT(*)',
      'FROM logs-discover-fallback-*',
    ]);
  });
});
