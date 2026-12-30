/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { getTracesPageHref } from './get_traces_page_href';

describe('getTracesPageHref', () => {
  const basePath = { prepend: (path: string) => `/base${path}` };

  it('opens the traces page for the range, over all environments', () => {
    const href = getTracesPageHref(basePath, { rangeFrom: 'now-15m', rangeTo: 'now' });
    const url = new URL(href, 'http://localhost');
    expect(url.pathname).toBe('/base/app/apm/traces');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      rangeFrom: 'now-15m',
      rangeTo: 'now',
      environment: 'ENVIRONMENT_ALL',
      kuery: '',
    });
  });

  it('escapes absolute ranges', () => {
    const href = getTracesPageHref(basePath, {
      rangeFrom: '2025-01-01T00:00:00.000Z',
      rangeTo: '2025-01-01T00:01:00.000Z',
    });
    expect(new URL(href, 'http://localhost').searchParams.get('rangeFrom')).toBe(
      '2025-01-01T00:00:00.000Z'
    );
  });
});
