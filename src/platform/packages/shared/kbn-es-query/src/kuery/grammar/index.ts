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

/**
 * POC: full KQL expressions are parsed with Elasticsearch's ANTLR grammar. Cursor parsing (autocomplete) and the
 * `Literal` start rule still use the peggy grammar, which has the cursor handling built in.
 */
export const parse = (expression: string, options: Partial<KueryParseOptions>): KueryNode => {
  if (typeof expression !== 'string' || options.parseCursor || options.startRule === 'Literal') {
    return parsePeggy(expression, options);
  }
  return parseWithAntlr(expression, { allowLeadingWildcards: options.allowLeadingWildcards });
};
