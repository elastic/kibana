/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

test('keeps configured fetch globals and encoder in the DOM realm', async () => {
  const response = new Response(new Blob(['body']), { status: 201 });
  expect(await response.text()).toBe('body');
  expect(response.status).toBe(201);
  expect(new TextEncoder().encode('body')).toBeInstanceOf(Uint8Array);
  expect(new Request('https://example.test/').url).toBe('https://example.test/');
  expect(new Headers({ 'x-test': 'configured' }).get('x-test')).toBe('configured');
});

test('preserves a fetch configured before the polyfill setup', () => {
  const originalFetch = fetch;
  const configuredFetch: typeof fetch = (...args) => originalFetch(...args);
  globalThis.fetch = configuredFetch;
  try {
    jest.isolateModules(() => {
      require('@kbn/jest/src/setup/polyfills.jsdom');
    });
    expect(fetch).toBe(configuredFetch);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

afterAll(() => {
  const originalFetch = fetch;
  globalThis.fetch = (...args) => originalFetch(...args);
});
