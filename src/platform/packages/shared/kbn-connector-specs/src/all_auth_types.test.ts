/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z } from '@kbn/zod/v4';
import * as authTypeSpecs from './all_auth_types';

// Actions registers every export of all_auth_types as an auth type at boot, so a stray helper
// export (a function, a constant) crashes Kibana with `Auth type "" has an invalid schema`.
describe('all_auth_types exports', () => {
  it.each(Object.entries(authTypeSpecs))('%s is a valid auth type definition', (_name, spec) => {
    expect(typeof spec.id).toBe('string');
    expect(spec.id.length).toBeGreaterThan(0);
    expect(spec.schema).toBeInstanceOf(z.ZodObject);
  });

  it('has unique ids', () => {
    const ids = Object.values(authTypeSpecs).map((spec) => spec.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
