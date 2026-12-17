/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apm } from '@elastic/apm-rum';
import { LensConfigBuilder } from '@kbn/lens-embeddable-utils';
import { LensPanelTransformError } from '../common/transforms/transform_error';
import { LensTransformError, withLensTransformErrorReporting } from './lens_transform_error';

jest.mock('@elastic/apm-rum', () => ({ apm: { captureError: jest.fn() } }));

const captureError = jest.mocked(apm.captureError);
const enabledBuilder = new LensConfigBuilder(undefined, true);
const disabledBuilder = new LensConfigBuilder(undefined, false);

describe('withLensTransformErrorReporting', () => {
  beforeEach(() => captureError.mockClear());

  it('returns the transform result without reporting', () => {
    const result = withLensTransformErrorReporting(
      { builder: enabledBuilder, direction: 'to_api', source: 'test' },
      () => 'ok'
    );
    expect(result).toBe('ok');
    expect(captureError).not.toHaveBeenCalled();
  });

  it('reports the original error to APM and throws a LensTransformError when the flag is enabled', () => {
    const cause = new Error('boom');
    const run = () =>
      withLensTransformErrorReporting(
        {
          builder: enabledBuilder,
          direction: 'from_api',
          source: 'embeddable',
          chartType: 'lnsXY',
        },
        () => {
          throw cause;
        }
      );

    expect(run).toThrow(LensTransformError);
    expect(run).toThrow('Unable to transform from the Lens API format: boom');
    expect(captureError).toHaveBeenCalledWith(cause, {
      labels: {
        error_type: 'LensTransformFromApiFailure',
        source: 'embeddable',
        chart_type: 'lnsXY',
      },
    });
  });

  it('uses the to_api error type and an unknown chart type by default', () => {
    const cause = new Error('boom');
    expect(() =>
      withLensTransformErrorReporting(
        { builder: enabledBuilder, direction: 'to_api', source: 'lens_client_create' },
        () => {
          throw cause;
        }
      )
    ).toThrow(LensTransformError);
    expect(captureError).toHaveBeenCalledWith(cause, {
      labels: {
        error_type: 'LensTransformToApiFailure',
        source: 'lens_client_create',
        chart_type: 'unknown',
      },
    });
  });

  it('labels an API chart type with its Lens visualization type', () => {
    const cause = new Error('boom');
    expect(() =>
      withLensTransformErrorReporting(
        {
          builder: enabledBuilder,
          direction: 'from_api',
          source: 'lens_client_get',
          chartType: 'treemap',
        },
        () => {
          throw cause;
        }
      )
    ).toThrow(LensTransformError);
    expect(captureError).toHaveBeenCalledWith(cause, {
      labels: {
        error_type: 'LensTransformFromApiFailure',
        source: 'lens_client_get',
        chart_type: 'lnsPie',
      },
    });
  });

  it('reports the cause of a LensPanelTransformError, labelled with its chart type', () => {
    const cause = new Error('boom');
    expect(() =>
      withLensTransformErrorReporting(
        { builder: enabledBuilder, direction: 'to_api', source: 'legacy_url_transform' },
        () => {
          throw new LensPanelTransformError({ direction: 'to_api', chartType: 'xy', cause });
        }
      )
    ).toThrow(LensTransformError);
    expect(captureError).toHaveBeenCalledWith(cause, {
      labels: {
        error_type: 'LensTransformToApiFailure',
        source: 'legacy_url_transform',
        chart_type: 'lnsXY',
      },
    });
  });

  it.each([
    ['a thrown value that is not an Error', 'boom'],
    [
      'a LensPanelTransformError whose cause is not an Error',
      new LensPanelTransformError({ direction: 'to_api', chartType: 'xy', cause: 'boom' }),
    ],
  ])('reports the LensTransformError for %s', (_, thrown) => {
    expect(() =>
      withLensTransformErrorReporting(
        { builder: enabledBuilder, direction: 'to_api', source: 'embeddable' },
        () => {
          throw thrown;
        }
      )
    ).toThrow(LensTransformError);
    expect(captureError).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'LensTransformError',
        message: expect.stringContaining('boom'),
      }),
      expect.any(Object)
    );
  });

  it('rethrows the original error without reporting when the flag is disabled', () => {
    const cause = new Error('boom');
    expect(() =>
      withLensTransformErrorReporting(
        { builder: disabledBuilder, direction: 'to_api', source: 'test' },
        () => {
          throw cause;
        }
      )
    ).toThrow(cause);
    expect(captureError).not.toHaveBeenCalled();
  });

  it('does not report an already wrapped error twice', () => {
    const inner = new LensTransformError({ direction: 'to_api', source: 'a', cause: 'x' });
    expect(() =>
      withLensTransformErrorReporting(
        { builder: enabledBuilder, direction: 'to_api', source: 'b' },
        () => {
          throw inner;
        }
      )
    ).toThrow(inner);
    expect(captureError).not.toHaveBeenCalled();
  });
});
