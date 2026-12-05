/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LensPanelTransformError, withLensPanelTransformContext } from './transform_error';

describe('withLensPanelTransformContext', () => {
  it('returns the transform result', () => {
    expect(
      withLensPanelTransformContext({ direction: 'from_api', chartType: 'xy' }, () => 'ok')
    ).toBe('ok');
  });

  it('rethrows failures as a LensPanelTransformError with direction, chart type and cause', () => {
    const cause = new Error('boom');
    let thrown: unknown;
    try {
      withLensPanelTransformContext({ direction: 'to_api', chartType: 'xy' }, () => {
        throw cause;
      });
    } catch (e) {
      thrown = e;
    }

    expect(thrown).toBeInstanceOf(LensPanelTransformError);
    expect(thrown).toMatchObject({
      message: 'Lens "xy" chart failed to transform to the API format: boom',
      direction: 'to_api',
      chartType: 'xy',
      cause,
    });
  });
});
