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
import { MissingVariableError } from './missing_variable_error';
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

  it('returns a plain EsError for other verification problems', () => {
    const error = createEsError(
      verificationError('Found 1 problem\nline 1:51: Unknown column [not_a_field]'),
      jest.fn(),
      services
    );

    expect(error).toBeInstanceOf(EsError);
    expect(error).not.toBeInstanceOf(UnknownIndexError);
  });

  describe('when a variable of an ES|QL query has no value', () => {
    // Mirrors what Elasticsearch sends: the type and reason of the error itself, with the
    // exception that caused it nested below.
    const esError = (type: string, reason: string, causedByType: string = type): IEsError => ({
      statusCode: 400,
      message: type,
      attributes: {
        error: {
          type,
          reason,
          root_cause: [{ type, reason }],
          caused_by: { type: causedByType, reason },
        },
      },
    });
    const create = (err: IEsError, esqlRequest?: Parameters<typeof createEsError>[4]) =>
      createEsError(err, jest.fn(), services, undefined, esqlRequest);

    it.each([
      ['line 1:46: Unknown query parameter [missing_var]', ['missing_var']],
      [
        'line 1:76: Unknown query parameter [a]; line 1:86: Unknown query parameter [b]; line 1:90: Unknown query parameter [a]',
        ['a', 'b'],
      ],
      [
        'line 1:37: Query parameter [?missing_var] is null or undefined, cannot be used as an identifier',
        ['missing_var'],
      ],
    ])('names the unbound variables in the message "%s" without the request', (reason, names) => {
      const error = create(esError('parsing_exception', reason));
      expect(error).toBeInstanceOf(MissingVariableError);
      expect(error).toHaveProperty('variables', { unbound: names, empty: [] });
    });

    it('names a variable with an empty list as its value from the message', () => {
      const error = create(
        esError(
          'parsing_exception',
          'line 1:37: Query parameter [??x] is null; line 1:37: Query parameter [??x] is null'
        )
      );
      expect(error).toHaveProperty('variables', { unbound: [], empty: ['x'] });
    });

    it.each([
      ['parsing_exception', "line 1:32: mismatched input '?missing_var' expecting {QUOTED_STRING}"],
      [
        'parsing_exception',
        'line 1:32: value of [LIMIT ?missing_var] must be a non negative integer',
      ],
      ['invalid_index_name_exception', 'Invalid index name [?missing_var], must not contain [?]'],
      [
        'verification_exception',
        'Found 1 problem\nline 1:39: Unresolved metadata pattern [??missing_var]',
      ],
    ])('attributes a %s to an unbound variable: %s', (type, reason) => {
      const error = create(esError(type, reason), {
        query: 'FROM logs | LIMIT ?missing_var',
        params: [{ _tstart: '2026-01-01' }],
      });
      expect(error).toBeInstanceOf(MissingVariableError);
      expect(error).toHaveProperty('variables', { unbound: ['missing_var'], empty: [] });
    });

    it.each([
      [
        "line 1:45: mismatched input '?missing_var' expecting {QUOTED_STRING}",
        'input_mismatch_exception',
      ],
      ["line 1:39: token recognition error at: '?'", 'lexer_no_viable_alt_exception'],
    ])('attributes a syntax error caused by %s to the variable', (reason, causedByType) => {
      const error = create(esError('parsing_exception', reason, causedByType), {
        query: 'FROM logs | DISSECT host ?missing_var',
      });
      expect(error).toHaveProperty('variables', { unbound: ['missing_var'], empty: [] });
    });

    it.each([
      [
        'verification_exception',
        'Found 1 problem\nline 1:42: second argument of [PERCENTILE(bytes, ?x)] must be [numeric]',
        'FROM logs | STATS c = PERCENTILE(bytes, ?x)',
      ],
      [
        'parsing_exception',
        'line 1:32: value of [LIMIT ?x] must be a non negative integer',
        'FROM logs | LIMIT ?x',
      ],
      [
        'verification_exception',
        'Found 1 problem\nline 1:53: Unknown column []',
        'FROM logs | STATS c = COUNT() BY ??x',
      ],
    ])('attributes a %s to a variable that has an empty value: %s', (type, reason, query) => {
      const error = create(esError(type, reason), { query, params: [{ x: '' }] });
      expect(error).toBeInstanceOf(MissingVariableError);
      expect(error).toHaveProperty('variables', { unbound: [], empty: ['x'] });
    });

    describe('when the error is not about the variable', () => {
      it.each([
        [
          'a typo in a column name, with an empty control',
          'verification_exception',
          'Found 1 problem\nline 1:38: Unknown column [bytez], did you mean [bytes]?',
          'FROM logs | WHERE bytez > 1 AND host == ?region',
          [{ region: '' }],
        ],
        [
          'a type error, with an empty control',
          'verification_exception',
          'Found 1 problem\nline 1:42: argument of [AVG(host)] must be [numeric], found [keyword]',
          'FROM logs | STATS a = AVG(host) | WHERE a > 0 AND ?region == ""',
          [{ region: '' }],
        ],
        [
          'a syntax error, with a variable that has no control',
          'parsing_exception',
          "line 1:54: no viable alternative at input '('",
          'FROM logs | WHERE bytes > ?x AND (',
          [],
        ],
        [
          'an empty identifier control that is not the cause of an unknown column',
          'verification_exception',
          'Found 1 problem\nline 1:38: Unknown column []',
          'FROM logs | WHERE bytes > ?x',
          [{ x: '' }],
        ],
      ])('does not blame a variable for %s', (_, type, reason, query, params) => {
        expect(create(esError(type, reason), { query, params })).not.toBeInstanceOf(
          MissingVariableError
        );
      });
    });

    it('does not blame the built-in time variables', () => {
      const error = create(
        esError(
          'parsing_exception',
          'line 1:76: Unknown query parameter [_tstart]; line 1:86: Unknown query parameter [_tend]'
        ),
        { query: 'FROM logs | STATS c = COUNT() BY BUCKET(@timestamp, 20, ?_tstart, ?_tend)' }
      );
      expect(error).not.toBeInstanceOf(MissingVariableError);
    });

    it('only names the controls when the built-in time variables are missing too', () => {
      const error = create(
        esError(
          'parsing_exception',
          'line 1:76: Unknown query parameter [_tstart]; line 1:90: Unknown query parameter [region]'
        )
      );
      expect(error).toHaveProperty('variables', { unbound: ['region'], empty: [] });
    });

    it('does not attribute a syntax error when every variable has a value', () => {
      const error = create(esError('parsing_exception', "line 1:1: mismatched input 'FORM'"), {
        query: 'FORM logs | WHERE bytes > ?threshold',
        params: [{ threshold: 5 }],
      });
      expect(error).not.toBeInstanceOf(MissingVariableError);
    });

    it('does not attribute a syntax error when the query has no variables', () => {
      const error = create(esError('parsing_exception', "line 1:1: mismatched input 'FORM'"), {
        query: 'FORM logs',
      });
      expect(error).not.toBeInstanceOf(MissingVariableError);
    });

    it('does not attribute other kinds of errors, even with an unbound variable', () => {
      const error = create(esError('illegal_argument_exception', 'something else'), {
        query: 'FROM logs | LIMIT ?missing_var',
      });
      expect(error).not.toBeInstanceOf(MissingVariableError);
    });
  });
});
