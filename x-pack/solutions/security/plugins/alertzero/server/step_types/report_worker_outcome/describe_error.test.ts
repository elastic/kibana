/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import {
  createAttachmentInvalidError,
  createConversationNotFoundError,
} from '@kbn/agent-builder-common';
import { describeError, describeErrorKind } from './describe_error';

class ResponseError extends Error {
  public readonly meta = { statusCode: 403 };
  constructor(message: string) {
    super(message);
    this.name = 'ResponseError';
  }
}

const responseError = (statusCode: number, error: Record<string, unknown>) =>
  new errors.ResponseError({
    statusCode,
    body: { error, status: statusCode },
    headers: {},
    warnings: null,
    meta: {} as never,
  });

describe('describeError', () => {
  it('names the error and keeps its message, for debug logs', () => {
    expect(describeError(new Error('search_phase_execution_exception'))).toBe(
      'Error: search_phase_execution_exception'
    );
  });

  it('describes a thrown non-error by its type only', () => {
    expect(describeError('a rendered value')).toBe('non-error string');
  });
});

describe('describeErrorKind', () => {
  it('names the error without its message, which may carry rendered input', () => {
    expect(describeErrorKind(new Error('index [secret] not found'))).toBe('Error');
  });

  it('adds the HTTP status of an Elasticsearch response error', () => {
    expect(describeErrorKind(new ResponseError('security_exception: unauthorized'))).toBe(
      'ResponseError (status 403)'
    );
  });

  it('describes a thrown non-error by its type only', () => {
    expect(describeErrorKind({ message: 'rendered' })).toBe('non-error object');
  });

  describe('Elasticsearch errors', () => {
    it('reads a transport timeout as its class, since its status is 0 rather than an HTTP status', () => {
      const timeout = new errors.TimeoutError('Request timed out', {
        statusCode: 0,
        body: null,
        headers: {},
        warnings: null,
        meta: {} as never,
      });

      expect(describeErrorKind(timeout)).toBe('TimeoutError');
    });

    it('adds the Elasticsearch error type, never its reason', () => {
      const error = responseError(403, {
        type: 'security_exception',
        reason:
          'action [indices:data/read/search] is unauthorized for user [analyst_1] on [logs-app]',
      });

      expect(describeErrorKind(error)).toBe('ResponseError (status 403, security_exception)');
    });

    it('adds the root cause type when a search phase failure wraps it', () => {
      const error = responseError(400, {
        type: 'search_phase_execution_exception',
        reason: 'all shards failed',
        root_cause: [{ type: 'parse_exception', reason: 'failed to parse [logs-app]' }],
      });

      expect(describeErrorKind(error)).toBe(
        'ResponseError (status 400, search_phase_execution_exception, parse_exception)'
      );
    });

    it('drops a root cause type equal to the error type', () => {
      const error = responseError(403, {
        type: 'security_exception',
        root_cause: [{ type: 'security_exception', reason: 'unauthorized' }],
      });

      expect(describeErrorKind(error)).toBe('ResponseError (status 403, security_exception)');
    });

    it('keeps the status alone when the body names no error type', () => {
      const error = new errors.ResponseError({
        statusCode: 502,
        body: '<html>bad gateway</html>',
        headers: {},
        warnings: null,
        meta: {} as never,
      });

      expect(describeErrorKind(error)).toBe('ResponseError (status 502)');
    });

    it.each([
      ['has spaces', 'index [logs-app] missing'],
      ['is over 64 characters', 'a'.repeat(65)],
      ['is not lower snake case', 'SecurityException'],
      ['is not a string', 42],
    ])('drops a type or root cause that %s', (_label, value) => {
      const error = responseError(400, { type: value, root_cause: [{ type: value }] });

      expect(describeErrorKind(error)).toBe('ResponseError (status 400)');
    });

    it.each([99, 600, Number.NaN, 0])(
      'drops the status %p, which is not an HTTP status',
      (statusCode) => {
        expect(describeErrorKind(responseError(statusCode, { type: 'security_exception' }))).toBe(
          'ResponseError (security_exception)'
        );
      }
    );
  });

  describe('Agent Builder errors', () => {
    it('adds the code and the status of a conversation that is not found', () => {
      const error = createConversationNotFoundError({ conversationId: 'conv-1' });

      expect(describeErrorKind(error)).toBe('Error (status 404, conversationNotFound)');
    });

    it('adds the code of an invalid attachment', () => {
      const error = createAttachmentInvalidError('too big');

      expect(describeErrorKind(error)).toBe('Error (status 400, attachmentInvalid)');
    });
  });

  describe('values that are not a closed vocabulary', () => {
    it('reads an error name that is not an identifier as Error', () => {
      const error = new Error('x');
      error.name = 'index [logs-app] missing';

      expect(describeErrorKind(error)).toBe('Error');
    });

    it('reads an error name over 64 characters as Error', () => {
      const error = new Error('x');
      error.name = 'A'.repeat(65);

      expect(describeErrorKind(error)).toBe('Error');
    });

    it.each([
      ['has spaces', 'conversation not found'],
      ['is over 64 characters', 'a'.repeat(65)],
      ['is not a string', 404],
    ])('drops a code that %s', (_label, code) => {
      const error = Object.assign(new Error('x'), { code });

      expect(describeErrorKind(error)).toBe('Error');
    });
  });
});
