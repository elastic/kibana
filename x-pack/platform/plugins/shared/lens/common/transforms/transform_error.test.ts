/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LensApiConfig, LensAttributes } from '@kbn/lens-embeddable-utils';
import { LensConfigBuilder } from '@kbn/lens-embeddable-utils';
import {
  getApiChartType,
  LensPanelTransformError,
  withLensPanelTransformContext,
} from './transform_error';

describe('getApiChartType', () => {
  const builder = new LensConfigBuilder();
  const lensAttributes = (attributes: Record<string, unknown>) => attributes as LensAttributes;
  const partition = (shape: string) =>
    lensAttributes({ visualizationType: 'lnsPie', state: { visualization: { shape } } });

  it('maps Lens attributes to their API chart type', () => {
    expect(
      getApiChartType(builder, lensAttributes({ visualizationType: 'lnsXY', state: {} }))
    ).toBe('xy');
  });

  it('maps a partition chart by its shape', () => {
    expect(getApiChartType(builder, partition('treemap'))).toBe('treemap');
  });

  it('keeps the type of an API config', () => {
    expect(getApiChartType(builder, { type: 'xy' } as LensApiConfig)).toBe('xy');
  });

  it('does not throw for a partition chart with an unknown shape', () => {
    expect(getApiChartType(builder, partition('other'))).toBe('lnsPie');
  });
});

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
