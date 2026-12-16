/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { normalizeStringError, normalizeStringErrorInHits } from './normalize_string_error';

describe('normalizeStringError', () => {
  it('returns the exact same reference when error is absent, null, or already an object', () => {
    const noError = { id: '1', status: 'completed' };
    const nullError = { id: '2', status: 'completed', error: null };
    const objError = {
      id: '3',
      status: 'failed',
      error: { type: 'StepError', message: 'boom' },
    };

    expect(normalizeStringError(noError)).toBe(noError);
    expect(normalizeStringError(nullError)).toBe(nullError);
    expect(normalizeStringError(objError)).toBe(objError);
  });

  it('parses a JSON-stringified SerializedError back into an object', () => {
    const serialized = {
      type: 'ConnectorExecutionError',
      message: 'upstream failed',
      details: { status: 502 },
      retryable: false,
    };
    const doc = { id: 'exec-1', status: 'failed', error: JSON.stringify(serialized) };

    const normalized = normalizeStringError(doc);

    expect(normalized).not.toBe(doc);
    expect(normalized.error).toEqual(serialized);
  });

  it('defaults type to Error when JSON object has message but no type', () => {
    const doc = { id: 'exec-2', error: JSON.stringify({ message: 'missing type' }) };

    expect(normalizeStringError(doc).error).toEqual({
      type: 'Error',
      message: 'missing type',
    });
  });

  it('wraps plain-text error strings as SerializedError', () => {
    const doc = { id: 'exec-3', error: 'Connection refused' };

    expect(normalizeStringError(doc).error).toEqual({
      type: 'Error',
      message: 'Connection refused',
    });
  });

  it('wraps non-SerializedError JSON strings (arrays, numbers, empty objects) as SerializedError', () => {
    expect(normalizeStringError({ id: 'a', error: '[1,2,3]' }).error).toEqual({
      type: 'Error',
      message: '[1,2,3]',
    });
    expect(normalizeStringError({ id: 'b', error: '42' }).error).toEqual({
      type: 'Error',
      message: '42',
    });
    expect(normalizeStringError({ id: 'c', error: '{}' }).error).toEqual({
      type: 'Error',
      message: '{}',
    });
  });

  it('normalizes an empty string error to undefined', () => {
    const doc = { id: 'exec-empty', error: '' };

    expect(normalizeStringError(doc).error).toBeUndefined();
  });
});

describe('normalizeStringErrorInHits', () => {
  it('normalizes string errors on search hits while leaving object errors untouched', () => {
    const objError = { type: 'StepError', message: 'already object' };
    const response = {
      hits: {
        hits: [
          {
            _id: '1',
            _source: {
              id: '1',
              error: JSON.stringify({ type: 'TaskRecoveryError', message: 'interrupted' }),
            },
          },
          {
            _id: '2',
            _source: { id: '2', error: objError },
          },
          {
            _id: '3',
          },
        ],
      },
    } as unknown as estypes.SearchResponse<{ id: string; error?: unknown }>;

    normalizeStringErrorInHits(response);

    expect(response.hits.hits[0]._source?.error).toEqual({
      type: 'TaskRecoveryError',
      message: 'interrupted',
    });
    expect(response.hits.hits[1]._source?.error).toBe(objError);
    expect(response.hits.hits[2]._source).toBeUndefined();
  });

  it('handles responses without hits safely', () => {
    const response = {} as unknown as estypes.SearchResponse<{ id: string }>;
    expect(normalizeStringErrorInHits(response)).toBe(response);
  });
});
