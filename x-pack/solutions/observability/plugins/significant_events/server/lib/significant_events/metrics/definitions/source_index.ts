/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Returns the index expression of a FROM or TS source query, without METADATA or later commands. */
export const splitSourceIndex = (esql: string): string => {
  const match = /^\s*(?:FROM|TS)\s+([^|]+?)(?:\s+METADATA\s+[^|]*)?\s*(?:\||$)/is.exec(esql.trim());
  if (!match) throw new Error('The source query must start with FROM or TS');
  return match[1].trim();
};
