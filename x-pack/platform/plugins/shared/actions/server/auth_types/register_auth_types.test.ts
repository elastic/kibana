/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AuthTypeRegistry } from './auth_type_registry';
import { registerAuthTypes } from './register_auth_types';

describe('registerAuthTypes', () => {
  it('registers every exported auth type without throwing (boot-time check)', () => {
    expect(() => registerAuthTypes(new AuthTypeRegistry())).not.toThrow();
  });
});
