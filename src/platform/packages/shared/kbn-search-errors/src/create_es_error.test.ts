/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { CoreStart } from '@kbn/core/public';
import { coreMock } from '@kbn/core/public/mocks';
import type { IEsError } from './types';
import { CircuitBreakerError } from './circuit_breaker_error';
import { createEsError } from './create_es_error';
import { EsError } from './es_error';
import { renderSearchError } from './render_search_error';
import { UnknownColumnError } from './unknown_column_error';
import { UnknownIndexError } from './unknown_index_error';
import { UnauthorizedIndexError } from './unauthorized_index_error';

const services = {
  application: coreMock.createStart().application,
  docLinks: { links: {} } as CoreStart['docLinks'],
};

const verificationError = (reason: string): IEsError => ({
  statusCode: 400,
  message: 'verification_exception',
  attributes: { error: { type: 'verification_exception', reason } },
});

const BREAKER_REASON =
  '[request] Data too large, data for [int[]] would be [141540/138.2kb], which is larger than the limit of [102400/100kb]';

const breakerCause = {
  type: 'circuit_breaking_exception',
  reason: BREAKER_REASON,
  bytes_wanted: 141540,
  bytes_limit: 102400,
  durability: 'TRANSIENT',
};

// Both shapes were returned by a local cluster with a lowered `indices.breaker.request.limit`.
const esqlCircuitBreakerError: IEsError = {
  statusCode: 429,
  message: 'circuit_breaking_exception',
  attributes: { error: { ...breakerCause, root_cause: [breakerCause] } },
};

const shardFailuresError = (
  shardCauses: ReadonlyArray<{ type: string; reason: string }>
): IEsError => ({
  statusCode: 429,
  message: 'status_exception',
  attributes: {
    error: {
      type: 'status_exception',
      reason: 'error while executing search',
      caused_by: {
        type: 'search_phase_execution_exception',
        reason: 'all shards failed',
        phase: 'query',
        grouped: true,
        failed_shards: shardCauses.map((reason, shard) => ({
          shard,
          index: 'logs',
          node: 'node-1',
          reason,
        })),
      },
    },
  },
});

const dslCircuitBreakerError = shardFailuresError([breakerCause]);

describe('createEsError', () => {
  describe('when Elasticsearch stops the search with a circuit breaker', () => {
    it.each([
      ['an ES|QL search', esqlCircuitBreakerError],
      ['a DSL search whose shards all failed', dslCircuitBreakerError],
    ])('returns a CircuitBreakerError that names the request breaker for %s', (_, esError) => {
      const error = createEsError(esError, jest.fn(), services);

      expect(error).toBeInstanceOf(CircuitBreakerError);
      expect(error).toHaveProperty('breakerNames', ['request']);
    });

    it('returns a plain EsError when only some shards fail on a circuit breaker', () => {
      const error = createEsError(
        shardFailuresError([
          breakerCause,
          { type: 'illegal_argument_exception', reason: 'Fielddata is disabled on [message]' },
        ]),
        jest.fn(),
        services
      );

      expect(error).toBeInstanceOf(EsError);
      expect(error).not.toBeInstanceOf(CircuitBreakerError);
    });

    it('keeps everything other consumers of EsError rely on', () => {
      const openInInspector = jest.fn();
      const error = createEsError(dslCircuitBreakerError, openInInspector, services);

      expect(error).toBeInstanceOf(EsError);
      expect(error.message).toBe(BREAKER_REASON);
      expect(renderSearchError(error)).toEqual(
        expect.objectContaining({ title: 'Cannot retrieve search results' })
      );
      expect(error).toHaveProperty('openInInspector', openInInspector);
    });
  });

  describe('when the data sources of the search are missing', () => {
    const openInInspector = jest.fn();
    const error = createEsError(
      verificationError('Unknown index [pm-missing-a,pm-missing-b]'),
      openInInspector,
      services
    );

    it('returns an UnknownIndexError with the missing data sources', () => {
      expect(error).toBeInstanceOf(UnknownIndexError);
      expect(error).toHaveProperty('indexNames', ['pm-missing-a', 'pm-missing-b']);
    });

    it('keeps everything other consumers of EsError rely on', () => {
      expect(error).toBeInstanceOf(EsError);
      expect(error.message).toBe('Unknown index [pm-missing-a,pm-missing-b]');
      expect(renderSearchError(error)).toEqual(
        expect.objectContaining({ title: 'Cannot retrieve search results' })
      );
      expect(error).toHaveProperty('openInInspector', openInInspector);
    });
  });

  describe('when Elasticsearch reports an index as not found', () => {
    // As returned for "FROM kibana_sample_data_logs, pm-missing-logs", where only one source exists.
    const indexNotFoundCause = {
      type: 'index_not_found_exception',
      reason: 'no such index [pm-missing-logs]',
      'resource.type': 'index_or_alias',
      'resource.id': 'pm-missing-logs',
      index_uuid: '_na_',
      index: 'pm-missing-logs',
    };
    const error = createEsError(
      {
        statusCode: 404,
        message: 'index_not_found_exception',
        attributes: { error: { ...indexNotFoundCause, root_cause: [indexNotFoundCause] } },
      },
      jest.fn(),
      services
    );

    it('returns an UnknownIndexError with the missing data source', () => {
      expect(error).toBeInstanceOf(UnknownIndexError);
      expect(error).toHaveProperty('indexNames', ['pm-missing-logs']);
    });
  });

  it('returns an UnknownColumnError with the missing columns', () => {
    const error = createEsError(
      verificationError(
        'Found 2 problems\nline 1:61: Unknown column [nope_a]\nline 1:78: Unknown column [nope_b]'
      ),
      jest.fn(),
      services
    );

    expect(error).toBeInstanceOf(UnknownColumnError);
    expect(error).toHaveProperty('columnNames', ['nope_a', 'nope_b']);
  });

  it('returns a plain EsError for other verification problems', () => {
    const error = createEsError(
      verificationError(
        'Found 1 problem\nline 1:56: argument of [ABS(Carrier)] must be [numeric], found value [Carrier] type [keyword]'
      ),
      jest.fn(),
      services
    );

    expect(error).toBeInstanceOf(EsError);
    expect(error).not.toBeInstanceOf(UnknownIndexError);
    expect(error).not.toBeInstanceOf(UnknownColumnError);
  });

  describe('when the user cannot read some of the data', () => {
    const reason =
      'action [indices:data/read/esql/search_shards] is unauthorized for user [u] with effective roles [r] on indices [secret-a,secret-b], this action is granted by the index privileges [read,all]';
    const openInInspector = jest.fn();
    const error = createEsError(
      {
        statusCode: 403,
        message: 'security_exception',
        attributes: { error: { type: 'security_exception', reason } },
      },
      openInInspector,
      services
    );

    it('returns an UnauthorizedIndexError with the unreadable indices', () => {
      expect(error).toBeInstanceOf(UnauthorizedIndexError);
      expect(error).toHaveProperty('indexNames', ['secret-a', 'secret-b']);
    });

    it('keeps everything other consumers of EsError rely on', () => {
      expect(error).toBeInstanceOf(EsError);
      expect(error.message).toBe(reason);
      expect(renderSearchError(error)).toEqual(
        expect.objectContaining({ title: 'Cannot retrieve search results' })
      );
      expect(error).toHaveProperty('openInInspector', openInInspector);
    });
  });
});
