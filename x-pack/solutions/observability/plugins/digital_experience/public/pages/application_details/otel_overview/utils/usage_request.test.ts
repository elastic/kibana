/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApplicationRequestOptions } from '../../../../hooks/use_application_data';
import { usageRequestOf } from './usage_request';

const OPTIONS = {
  signal: new AbortController().signal,
  params: { path: { serviceName: 'shop' }, query: { start: 'now-15m', end: 'now' } },
} as ApplicationRequestOptions;

/** The query that `usageRequestOf` sends. */
const queryOf = async (request: ReturnType<typeof usageRequestOf>) => {
  const fetch = jest.fn().mockResolvedValue({});
  await request({ fetch } as never, OPTIONS);
  const [[, { params }]] = fetch.mock.calls;
  return params.query;
};

describe('usageRequestOf', () => {
  it('narrows the usage by the Overview filters and leaves the segments out', async () => {
    const query = await queryOf(usageRequestOf({ kuery: 'user.id: 1' }));

    expect(query).toEqual({ start: 'now-15m', end: 'now', kuery: 'user.id: 1' });
  });

  it('asks for the segments of the Overview', async () => {
    const query = await queryOf(usageRequestOf({}, { withSegments: true }));

    expect(query).toMatchObject({ withSegments: 'true' });
  });
});
