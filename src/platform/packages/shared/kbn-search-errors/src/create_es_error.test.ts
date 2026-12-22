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
import { createEsError } from './create_es_error';
import { EsError } from './es_error';
import { renderSearchError } from './render_search_error';
import { UnknownColumnError } from './unknown_column_error';
import { UnknownIndexError } from './unknown_index_error';

const services = {
  application: coreMock.createStart().application,
  docLinks: { links: {} } as CoreStart['docLinks'],
};

const verificationError = (reason: string): IEsError => ({
  statusCode: 400,
  message: 'verification_exception',
  attributes: { error: { type: 'verification_exception', reason } },
});

describe('createEsError', () => {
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

  describe('when the query uses columns that do not exist', () => {
    const reason =
      'Found 2 problems\nline 1:61: Unknown column [nope_a]\nline 1:78: Unknown column [nope_b]';
    const openInInspector = jest.fn();
    const error = createEsError(verificationError(reason), openInInspector, services);

    it('returns an UnknownColumnError with the missing columns', () => {
      expect(error).toBeInstanceOf(UnknownColumnError);
      expect(error).toHaveProperty('columnNames', ['nope_a', 'nope_b']);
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

  it('reports the missing data source when a column is missing too', () => {
    const error = createEsError(
      verificationError(
        'Found 2 problems\nline 1:44: Unknown index [lookup-a]\nline 1:80: Unknown column [nope_a]'
      ),
      jest.fn(),
      services
    );

    expect(error).toBeInstanceOf(UnknownIndexError);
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
});
