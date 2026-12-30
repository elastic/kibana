/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readdirSync } from 'fs';
import { loadDistributorRecording, RECORDINGS_DIR } from './load_recording';
import { getRequestKey } from './recording';

describe.each(readdirSync(RECORDINGS_DIR))('recorded distributor exchanges of %s', (recording) => {
  const { exchanges } = loadDistributorRecording(recording);

  it('has exchanges', () => {
    expect(exchanges.length).toBeGreaterThan(0);
  });

  it('keys every exchange by the request it holds', () => {
    expect(
      exchanges.map(({ requestKey, request }) => [
        requestKey,
        request === undefined ? '' : getRequestKey(JSON.stringify(request)),
      ])
    ).toEqual(exchanges.map(({ requestKey }) => [requestKey, requestKey]));
  });

  it('holds no sealed credentials or per-run hash in a request', () => {
    expect(
      exchanges.flatMap(({ request }) =>
        typeof request === 'object' && request !== null
          ? Object.keys(request).filter((field) => ['credentials', 'config_hash'].includes(field))
          : []
      )
    ).toEqual([]);
  });
});
