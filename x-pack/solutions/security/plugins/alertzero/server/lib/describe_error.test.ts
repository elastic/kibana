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

    it('lists every distinct root cause, shard failure and nested cause type', () => {
      const error = responseError(400, {
        type: 'search_phase_execution_exception',
        root_cause: [{ type: 'parse_exception' }, { type: 'query_shard_exception' }],
        failed_shards: [
          { reason: { type: 'query_shard_exception' } },
          { reason: { type: 'illegal_argument_exception', reason: 'index [logs-app] is closed' } },
        ],
        caused_by: {
          type: 'x_content_parse_exception',
          caused_by: { type: 'json_parse_exception' },
        },
      });

      expect(describeErrorKind(error)).toBe(
        'ResponseError (status 400, search_phase_execution_exception, parse_exception, query_shard_exception, illegal_argument_exception, x_content_parse_exception)'
      );
    });

    it('keeps at most five Elasticsearch types', () => {
      const error = responseError(400, {
        type: 'a_exception',
        root_cause: [{ type: 'b_exception' }, { type: 'c_exception' }, { type: 'd_exception' }],
        failed_shards: [{ reason: { type: 'e_exception' } }, { reason: { type: 'f_exception' } }],
      });

      expect(describeErrorKind(error)).toBe(
        'ResponseError (status 400, a_exception, b_exception, c_exception, d_exception, e_exception)'
      );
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
      ['is over 61 characters', `${'a'.repeat(52)}_exception`],
      ['is not lower snake case', 'SecurityException'],
      ['does not end in _exception', 'user_alice_pw123'],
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

      expect(describeErrorKind(error)).toBe(
        'ServerSentEventError (status 404, conversationNotFound)'
      );
    });

    it('adds the code of an invalid attachment', () => {
      const error = createAttachmentInvalidError('too big');

      expect(describeErrorKind(error)).toBe('ServerSentEventError (status 400, attachmentInvalid)');
    });
  });

  describe('Inference and Agent Builder server-sent errors', () => {
    it('reads the status from meta.status and the code from meta.errCode', () => {
      const error = Object.assign(new Error('x'), {
        code: 'agentExecutionError',
        meta: { status: 429, errCode: 'contextLengthExceeded' },
      });

      expect(describeErrorKind(error)).toBe(
        'Error (status 429, agentExecutionError, contextLengthExceeded)'
      );
    });

    it.each(['index [logs-app]', 'alice'])('drops the errCode %s', (errCode) => {
      const error = Object.assign(new Error('x'), { meta: { errCode } });

      expect(describeErrorKind(error)).toBe('Error');
    });
  });

  describe('wrapped errors', () => {
    it('names the classes of the errors it wraps, outermost first, never their messages', () => {
      const timeout = new errors.TimeoutError('Request timed out', {
        statusCode: 0,
        body: null,
        headers: {},
        warnings: null,
        meta: {} as never,
      });
      const error = Object.assign(new Error('index [logs-app] failed'), {
        cause: Object.assign(new Error('x'), { cause: timeout }),
      });

      expect(describeErrorKind(error)).toBe('Error (caused by Error > TimeoutError)');
    });

    it('keeps the status and Elasticsearch type of a wrapped Elasticsearch error', () => {
      const error = Object.assign(new Error('wrapped'), {
        cause: responseError(403, { type: 'security_exception', reason: 'user analyst_1 denied' }),
      });

      expect(describeErrorKind(error)).toBe(
        'Error (caused by ResponseError (status 403, security_exception))'
      );
    });

    it('follows at most two levels of causes', () => {
      const error = Object.assign(new Error('a'), {
        cause: Object.assign(new Error('b'), {
          cause: Object.assign(new TypeError('c'), { cause: new RangeError('d') }),
        }),
      });

      expect(describeErrorKind(error)).toBe('Error (caused by Error > TypeError)');
    });
  });

  it('keeps the kind within 800 characters, whatever the error carries', () => {
    const type = (prefix: string) => `${prefix}${'a'.repeat(50 - prefix.length)}_exception`;
    const word = (prefix: string) => `${prefix}${'a'.repeat(62 - prefix.length)}B`;
    const resp = (prefix: string) =>
      Object.assign(
        responseError(400, {
          type: type(`${prefix}1`),
          root_cause: ['2', '3', '4'].map((n) => ({ type: type(`${prefix}${n}`) })),
          failed_shards: ['5', '6'].map((n) => ({ reason: { type: type(`${prefix}${n}`) } })),
        }),
        { code: word('c'), name: word('N') }
      );
    const withErrCode = (error: Error) =>
      Object.assign(error, {
        meta: { ...(error as Error & { meta: object }).meta, errCode: word('e') },
      });
    const inner = Object.assign(withErrCode(resp('b')), { cause: withErrCode(resp('c')) });
    const error = Object.assign(withErrCode(resp('a')), { cause: inner });

    const kind = describeErrorKind(error);

    expect(kind.length).toBeLessThanOrEqual(800);
    expect(kind).toContain(type('a1'));
  });

  it('keeps a Elasticsearch type of 61 characters and drops one of 62', () => {
    const kept = `${'a'.repeat(51)}_exception`;
    const dropped = `${'a'.repeat(52)}_exception`;

    expect(describeErrorKind(responseError(400, { type: kept }))).toBe(
      `ResponseError (status 400, ${kept})`
    );
    expect(describeErrorKind(responseError(400, { type: dropped }))).toBe(
      'ResponseError (status 400)'
    );
  });

  describe('an error that cannot be read', () => {
    it('falls back to Error when a getter throws, since it runs inside failure handlers', () => {
      const error = new Error('x');
      Object.defineProperty(error, 'meta', {
        get: () => {
          throw new Error('boom');
        },
      });

      expect(describeErrorKind(error)).toBe('Error');
    });
  });

  describe('names and codes that look like data', () => {
    it.each(['customer_pii_index', 'analyst_1', 'index-logs'])(
      'reads the name %s as Error',
      (name) => {
        const error = new Error('x');
        error.name = name;

        expect(describeErrorKind(error)).toBe('Error');
      }
    );

    it.each(['analyst_1', 'user_alice_pw123', 'Analyst', 'jsmith'])('drops the code %s', (code) => {
      expect(describeErrorKind(Object.assign(new Error('x'), { code }))).toBe('Error');
    });

    it.each([
      'ECONNRESET',
      'ERR_INVALID_ARG_TYPE',
      'UND_ERR_CONNECT_TIMEOUT',
      'ABORT_ERR',
      'attachmentInvalid',
    ])('keeps the code %s', (code) => {
      expect(describeErrorKind(Object.assign(new Error('x'), { code }))).toBe(`Error (${code})`);
    });
  });

  describe('a subclass that does not set its name', () => {
    it('reads the class name', () => {
      const error = new Error('index [logs-app]');
      Object.setPrototypeOf(
        error,
        Object.create(Error.prototype, { constructor: { value: { name: 'UnnamedFailure' } } })
      );

      expect(describeErrorKind(error)).toBe('UnnamedFailure');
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
