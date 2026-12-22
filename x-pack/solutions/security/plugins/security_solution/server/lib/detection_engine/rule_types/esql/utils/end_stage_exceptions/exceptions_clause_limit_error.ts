/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const CLAUSE_LIMIT_REASON = 'too many nested clauses';

/** The parser of ES|QL rejects a statement that passes one of two limits. Both are cluster settings from Elasticsearch 9.7. */
const PARSER_LIMIT_REASONS = [
  'exceeded the maximum number of binary operators',
  'exceeded the maximum number of left parentheses',
];

/** The lowest value of each setting that the exceptions work with. The parentheses setting counts the opening and the closing ones, and the parser allows half of it as left parentheses (500 in each stage). */
const PARSER_SETTING_MINIMUMS: Readonly<Record<string, number>> = {
  'esql.query.max_parentheses_count': 1000,
  'esql.query.max_binary_operators_per_expression': 1000,
};
const PARSER_SETTING = /\[(esql\.query\.[a-z_]+)\]/;

/** The sentence of the parser inside the message of the error, which Elasticsearch wraps in its `Root causes` lines. */
const PARSER_SENTENCE = /ES\|QL statement exceeded[^\r\n]*/;

const explainParserLimit = (elasticsearchError: string): string => {
  const elasticsearchReason = PARSER_SENTENCE.exec(elasticsearchError)?.[0] ?? elasticsearchError;
  const setting = PARSER_SETTING.exec(elasticsearchReason)?.[1];
  const minimum = setting == null ? undefined : PARSER_SETTING_MINIMUMS[setting];
  const removal = 'remove comparisons in your rule query or exception items';
  const fix =
    minimum == null
      ? `Remove comparisons in your rule query or exception items.`
      : `Set [${setting}] to at least ${minimum}, or ${removal}.`;
  return `The rule did not run: Elasticsearch rejected the query for passing a parser limit (${elasticsearchReason}). ${fix}`;
};

/** Thrown when Elasticsearch rejects a query that has exceptions at the end for passing a limit that the rule query and the exceptions share, so that the message says so. */
export class ExceptionsClauseLimitError extends Error {
  constructor(elasticsearchReason: string) {
    super(
      PARSER_LIMIT_REASONS.some((reason) => elasticsearchReason.includes(reason))
        ? explainParserLimit(elasticsearchReason)
        : `The rule did not run because Elasticsearch rejected the query for having too many clauses (${elasticsearchReason}). The WHERE expressions of the rule query and the exceptions on the output columns are counted together. Remove comparisons from the rule query, or remove values or exception items from those exceptions.`
    );
    this.name = 'ExceptionsClauseLimitError';
  }
}

/** The error of a request that has exceptions at the end of its query, explained when Elasticsearch ran out of clauses or passed a limit of its parser. */
export const explainClauseLimit = (error: Error): Error => {
  const message = error?.message ?? '';
  return [CLAUSE_LIMIT_REASON, ...PARSER_LIMIT_REASONS].some((reason) => message.includes(reason))
    ? new ExceptionsClauseLimitError(message)
    : error;
};
