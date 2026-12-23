/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { KibanaRequest } from '@kbn/core-http-server';
import { z } from '@kbn/zod/v4';
import { validateAndDecodeParams } from './validate_and_decode_params';

describe('validateAndDecodeParams', () => {
  it('does nothing if no schema is provided', () => {
    const request = {} as KibanaRequest;
    expect(validateAndDecodeParams(request, undefined)).toEqual(undefined);
  });

  it('formats and strips nullish request params', () => {
    const request = {
      params: {
        my_path_param: 'test',
      },
      query: {},
    } as KibanaRequest;

    expect(validateAndDecodeParams(request, z.object({}))).toEqual({
      path: {
        my_path_param: 'test',
      },
    });
  });
});
