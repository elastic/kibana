/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ExceptionsClauseLimitError, explainClauseLimit } from './exceptions_clause_limit_error';

describe('explainClauseLimit', () => {
  it('explains that the exceptions share the clauses with the rule query', () => {
    const error = explainClauseLimit(
      new Error('failed to create query: Query contains too many nested clauses')
    );

    expect(error).toBeInstanceOf(ExceptionsClauseLimitError);
    expect(error.message).toContain('rejected the query for having too many clauses');
    expect(error.message).toContain(
      'The WHERE expressions of the rule query and the exceptions on the output columns are counted together.'
    );
  });

  it('explains the limit of binary operators and names its cluster setting and default', () => {
    const reason =
      'line 1:1: ES|QL statement exceeded the maximum number of binary operators allowed between commas or pipes (1000), set by the [esql.query.max_binary_operators_per_expression] cluster setting';

    const error = explainClauseLimit(new Error(reason));

    expect(error).toBeInstanceOf(ExceptionsClauseLimitError);
    expect(error.message).toContain(
      `The rule did not run: Elasticsearch rejected the query for passing a parser limit (${reason.replace(
        'line 1:1: ',
        ''
      )}).`
    );
    expect(error.message).toContain(
      'Set [esql.query.max_binary_operators_per_expression] to at least 1000, or remove comparisons in your rule query or exception items.'
    );
  });

  it('keeps only the sentence of the parser when Elasticsearch wraps it in root causes', () => {
    const error = explainClauseLimit(
      new Error(
        'Error while performing ES|QL search: parsing_exception\n\tRoot causes:\n\t\tparsing_exception: line -1:-1: ES|QL statement exceeded the maximum number of left parentheses allowed in an expression (200), which is half of the [esql.query.max_parentheses_count] cluster setting'
      )
    );

    expect(error.message).toContain(
      'for passing a parser limit (ES|QL statement exceeded the maximum number of left parentheses allowed in an expression (200), which is half of the [esql.query.max_parentheses_count] cluster setting).'
    );
    expect(error.message).not.toContain('Root causes');
    expect(error.message).not.toContain('Error while performing');
  });

  it('explains the limit of left parentheses and names its cluster setting and default', () => {
    const error = explainClauseLimit(
      new Error(
        'line 1:1: ES|QL statement exceeded the maximum number of left parentheses allowed in an expression (500), which is half of the [esql.query.max_parentheses_count] cluster setting'
      )
    );

    expect(error).toBeInstanceOf(ExceptionsClauseLimitError);
    expect(error.message).toContain(
      'Set [esql.query.max_parentheses_count] to at least 1000, or remove comparisons in your rule query or exception items.'
    );
  });

  it('explains the limits of a version that does not name a cluster setting, without naming one', () => {
    const error = explainClauseLimit(
      new Error('ES|QL statement exceeded the maximum number of left parentheses allowed (500)')
    );

    expect(error).toBeInstanceOf(ExceptionsClauseLimitError);
    expect(error.message).not.toContain('Set [');
    expect(error.message).toContain('rejected the query for passing a parser limit');
    expect(error.message).toContain('Remove comparisons in your rule query or exception items.');
  });

  it('leaves any other error as it is', () => {
    const original = new Error('security_exception: action is unauthorized');

    expect(explainClauseLimit(original)).toBe(original);
  });

  it('leaves an error without a message as it is', () => {
    const original = new Error();

    expect(explainClauseLimit(original)).toBe(original);
  });
});
