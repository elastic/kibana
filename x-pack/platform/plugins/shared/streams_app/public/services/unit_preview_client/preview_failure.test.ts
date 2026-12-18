/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { createPreviewRouteError } from './fixture_unit_preview_client';
import { isSessionStopping, toPreviewFailure } from './preview_failure';

describe('toPreviewFailure', () => {
  it('reads the diagnostics of a draft that does not compile', () => {
    const error = createPreviewRouteError(400, 'the draft does not compile.', {
      valid: false,
      diagnostics: [
        { severity: 'error', code: 'E101', message: 'bad statement', path: '/processors/1' },
        { severity: 'error', message: 'processors.0.config: is required' },
        { code: 'E000' },
        'not a diagnostic',
      ],
    });

    expect(toPreviewFailure(error)).toEqual({
      kind: 'rejectedDraft',
      diagnostics: [
        { code: 'E101', message: 'bad statement', path: '/processors/1' },
        { code: '', message: 'processors.0.config: is required' },
      ],
    });
  });

  it('reads the detail of a request the service refused, and not the message', () => {
    const error = createPreviewRouteError(400, 'the service answered 400.', {
      detail: 'node main does not carry the signal traces',
    });

    expect(toPreviewFailure(error)).toEqual({
      kind: 'refused',
      detail: 'node main does not carry the signal traces',
    });
  });

  it('reads the message of a request that the checks of Kibana refused', () => {
    const error = createPreviewRouteError(400, 'unit must be an object');

    expect(toPreviewFailure(error)).toEqual({ kind: 'refused', detail: 'unit must be an object' });
  });

  it.each([
    [403, 'forbidden'],
    [404, 'notFound'],
    [413, 'tooLarge'],
    [429, 'busy'],
    [501, 'notAvailable'],
    [503, 'notConfigured'],
  ])('maps a %i to %s', (status, kind) => {
    expect(toPreviewFailure(createPreviewRouteError(status, 'message', { detail: 'why' }))).toEqual(
      {
        kind,
      }
    );
  });

  it('maps a 502 to failed, with the detail of the service', () => {
    const error = createPreviewRouteError(502, 'the service answered 500.', { detail: 'timeout' });

    expect(toPreviewFailure(error)).toEqual({ kind: 'failed', detail: 'timeout' });
  });

  it('maps any other status and any other error to failed', () => {
    expect(
      toPreviewFailure(createPreviewRouteError(500, 'An internal server error occurred'))
    ).toEqual({ kind: 'failed' });
    expect(toPreviewFailure(new Error('Network down'))).toEqual({ kind: 'failed' });
    expect(toPreviewFailure('broken')).toEqual({ kind: 'failed' });
  });

  it('recognises an aborted request', () => {
    const error = new DOMException('The request was aborted', 'AbortError');

    expect(toPreviewFailure(error)).toEqual({ kind: 'aborted' });
  });
});

describe('isSessionStopping', () => {
  it('is true for the two failures that asking again cannot fix', () => {
    expect(isSessionStopping({ kind: 'notAvailable' })).toBe(true);
    expect(isSessionStopping({ kind: 'notConfigured' })).toBe(true);
  });

  it('is false for the others', () => {
    expect(isSessionStopping({ kind: 'busy' })).toBe(false);
    expect(isSessionStopping({ kind: 'failed' })).toBe(false);
    expect(isSessionStopping({ kind: 'rejectedDraft', diagnostics: [] })).toBe(false);
  });
});
