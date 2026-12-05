/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ZodType } from '@kbn/zod';

import { defineResetSessionRoutes } from './reset_session';
import { defineUnauthenticatedRoutes } from './unauthenticated';
import { routeDefinitionParamsMock } from '../index.mock';

describe.each([
  ['reset session', defineResetSessionRoutes],
  ['unauthenticated', defineUnauthenticatedRoutes],
])('%s view query validation', (_name, defineRoutes) => {
  it('accepts optional strings and rejects unknown keys and non-string values', () => {
    const routeParams = routeDefinitionParamsMock.create();
    defineRoutes(routeParams);

    const [{ validate }] = routeParams.httpResources.register.mock.calls[0];
    const queryValidator = (validate as { query: ZodType }).query;
    expect(queryValidator.parse(undefined)).toEqual({});
    expect(queryValidator.parse({})).toEqual({});
    expect(queryValidator.parse({ next: '' })).toEqual({ next: '' });
    expect(queryValidator.parse({ next: '/app/home' })).toEqual({ next: '/app/home' });
    const longNext = 'x'.repeat(2049);
    expect(queryValidator.parse({ next: longNext })).toEqual({ next: longNext });
    expect(queryValidator.safeParse({ next: 1 }).success).toBe(false);
    expect(queryValidator.safeParse({ next: null }).success).toBe(false);
    expect(queryValidator.safeParse({ next: ['a', 'b'] }).success).toBe(false);
    expect(queryValidator.safeParse({ extra: 'value' }).success).toBe(false);
  });
});
