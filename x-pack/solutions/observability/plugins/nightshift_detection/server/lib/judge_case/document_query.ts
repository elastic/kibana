/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isSubQuery, Parser } from '@elastic/esql';

/**
 * The commands a query returning documents may have: any other computes or multiplies rows, so its
 * rows are a measurement, not documents. Its own list, not Known failures' command sets in
 * `compile_known_failure_query.ts`: it classifies any strategy's evidence query, and it allows `LIMIT`.
 */
const DOCUMENT_COMMANDS: ReadonlySet<string> = new Set([
  'from',
  'where',
  'sort',
  'limit',
  'keep',
  'drop',
]);

/**
 * Whether an evidence query returns documents: it parses, starts with a `FROM` that reads no
 * subquery, and has only `FROM`, `WHERE`, `SORT`, `LIMIT`, `KEEP` and `DROP` commands (a `SET`
 * header allowed).
 */
export const isDocumentQuery = (query: string): boolean => {
  const { root, errors } = Parser.parse(query);
  if (errors.length > 0) {
    return false;
  }
  const [source] = root.commands;
  if (source?.name !== 'from' || source.args.some(isSubQuery)) {
    return false;
  }
  return root.commands.every(({ name }) => DOCUMENT_COMMANDS.has(name));
};
