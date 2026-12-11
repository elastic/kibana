/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse as parsePeggy } from './grammar.peggy';
import { parseWithAntlr } from './antlr_parse';
import type { KueryNode, KueryParseOptions } from '../types';

const MAX_ANTLR_BOOLEAN_OPERATORS = 1_000;

/**
 * POC: KQL expressions use Elasticsearch's ANTLR grammar, with peggy for cursor parsing, the `Literal` start rule,
 * and expressions that exceed ANTLR's call stack.
 */
export const parse = (expression: string, options: Partial<KueryParseOptions>): KueryNode => {
  if (typeof expression !== 'string' || options.parseCursor || options.startRule === 'Literal') {
    return parsePeggy(expression, options);
  }
  // Long boolean chains can exceed the stack while ANTLR parses its right-associative query rule.
  if ((expression.match(/\b(?:and|or)\b/gi)?.length ?? 0) > MAX_ANTLR_BOOLEAN_OPERATORS) {
    return parsePeggy(expression, options);
  }
  try {
    return parseWithAntlr(expression, { allowLeadingWildcards: options.allowLeadingWildcards });
  } catch (error) {
    // ANTLR's right-associative query rule overflows the stack on very long boolean chains.
    if (error instanceof RangeError && error.message === 'Maximum call stack size exceeded') {
      return parsePeggy(expression, options);
    }
    throw error;
  }
};
