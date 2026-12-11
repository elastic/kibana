/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Ajv compiles schemas with `new Function`, which the page CSP forbids.
// `@rjsf/validator-ajv8` is not installed: importing it throws, so this test fails too.
const mockLoaded: string[] = [];

jest.mock('ajv', () => mockLoaded.push('ajv'), { virtual: true });
jest.mock('ajv-formats', () => mockLoaded.push('ajv-formats'), { virtual: true });

describe('page app imports', () => {
  it('does not load Ajv', async () => {
    await import('./page_app');
    expect(mockLoaded).toEqual([]);
  });
});
