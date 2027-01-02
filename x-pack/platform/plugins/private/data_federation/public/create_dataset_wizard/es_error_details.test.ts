/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getEsErrorDetails, toError } from './es_error_details';

const verificationError = {
  root_cause: [
    { type: 'verification_exception', reason: 'Found 1 problem\nline 1:6: Unknown index [x]' },
  ],
  type: 'verification_exception',
  reason: 'Found 1 problem\nline 1:6: Unknown index [x]',
};

describe('getEsErrorDetails', () => {
  it('reads the error of a search error (attributes.error)', () => {
    const error = Object.assign(new Error('verification_exception'), {
      statusCode: 400,
      attributes: { error: verificationError },
    });

    expect(getEsErrorDetails(error)).toEqual({
      type: 'verification_exception',
      reason: 'Found 1 problem\nline 1:6: Unknown index [x]',
      status: 400,
    });
  });

  it('reads the error of an HTTP error whose body is the Elasticsearch response (body.error)', () => {
    const error = Object.assign(new Error('Bad Request'), {
      body: { error: verificationError, status: 400 },
    });

    expect(getEsErrorDetails(error)).toMatchObject({
      type: 'verification_exception',
      reason: 'Found 1 problem\nline 1:6: Unknown index [x]',
      status: 400,
    });
  });

  it('reads the error of a Kibana server response (body.attributes.error)', () => {
    const error = Object.assign(new Error('Bad Request'), {
      body: {
        statusCode: 403,
        error: 'Forbidden',
        message: 'security_exception',
        attributes: { error: { type: 'security_exception', reason: 'Access Denied' } },
      },
    });

    expect(getEsErrorDetails(error)).toMatchObject({
      type: 'security_exception',
      reason: 'Access Denied',
      status: 403,
    });
  });

  it('reads the error of an Elasticsearch client error (meta.body.error)', () => {
    const error = Object.assign(new Error('response_exception'), {
      meta: { body: { error: verificationError, status: 400 } },
    });

    expect(getEsErrorDetails(error)).toMatchObject({ type: 'verification_exception', status: 400 });
  });

  it('falls back to the root cause', () => {
    const error = {
      attributes: {
        error: {
          root_cause: [{ type: 'illegal_argument_exception', reason: 'bad' }],
          caused_by: { type: 'json_parse_exception', reason: 'Unexpected character' },
        },
      },
    };

    expect(getEsErrorDetails(error)).toEqual({
      type: 'illegal_argument_exception',
      reason: 'bad',
      status: undefined,
    });
  });

  it('falls back to the message of a plain error', () => {
    expect(getEsErrorDetails(new Error('Unable to create the data view'))).toEqual({
      reason: 'Unable to create the data view',
      status: undefined,
    });
    expect(getEsErrorDetails('boom')).toEqual({ reason: 'boom' });
    expect(getEsErrorDetails(undefined)).toBeUndefined();
  });
});

describe('toError', () => {
  it('keeps an Error as it is', () => {
    const error = new Error('x');
    expect(toError(error)).toBe(error);
  });

  it('turns a rejected Elasticsearch error object into an Error with its reason', () => {
    const error = toError({ attributes: { error: verificationError } });

    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe('Found 1 problem\nline 1:6: Unknown index [x]');
    expect(getEsErrorDetails(error)?.type).toBe('verification_exception');
  });

  it('wraps anything else', () => {
    expect(toError('boom').message).toBe('boom');
  });
});
