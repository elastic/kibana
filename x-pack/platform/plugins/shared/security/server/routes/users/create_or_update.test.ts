/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { z } from '@kbn/zod';

import { defineCreateOrUpdateUserRoutes } from './create_or_update';
import { routeDefinitionParamsMock } from '../index.mock';

describe('Create or update user route', () => {
  it('validates the user and preserves optional fields and defaults', () => {
    const routeParams = routeDefinitionParamsMock.create();
    defineCreateOrUpdateUserRoutes(routeParams);

    const [routeConfig] = routeParams.router.post.mock.calls[0];
    const bodySchema = (routeConfig.validate as any).body as z.ZodType;
    expect(bodySchema.parse({ username: 'user', roles: [] })).toEqual({
      username: 'user',
      roles: [],
      enabled: true,
    });
    expect(
      bodySchema.parse({
        username: 'user',
        password: 'password',
        roles: ['role'],
        full_name: null,
        email: null,
        metadata: { nested: { value: 1 } },
        enabled: false,
      })
    ).toEqual({
      username: 'user',
      password: 'password',
      roles: ['role'],
      full_name: null,
      email: null,
      metadata: { nested: { value: 1 } },
      enabled: false,
    });
    expect(() => bodySchema.parse({ username: 'user', roles: Array(101).fill('role') })).toThrow();
    expect(() => bodySchema.parse({ username: 'user', roles: [''] })).toThrow();
    expect(() => bodySchema.parse({ username: 'user', roles: [], password: '' })).toThrow();
    expect(() => bodySchema.parse({ username: 'user', roles: [], extra: true })).toThrow();
  });
});
