/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { configSchema } from './config';

describe('webmcp config', () => {
  it('is enabled by default in dev mode and can be turned off there', () => {
    expect(configSchema.validate({}, { dev: true })).toEqual({ enabled: true });
    expect(configSchema.validate({ enabled: false }, { dev: true })).toEqual({ enabled: false });
  });

  it('is off outside dev mode and refuses to be turned on', () => {
    expect(configSchema.validate({}, { dev: false })).toEqual({ enabled: false });
    expect(() => configSchema.validate({ enabled: true }, { dev: false })).toThrow();
  });
});
