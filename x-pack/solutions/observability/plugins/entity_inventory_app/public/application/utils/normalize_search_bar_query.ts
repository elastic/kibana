/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Query } from '@kbn/es-query';

export interface SearchBarQuery {
  language: 'kuery' | 'lucene';
  query: string;
}

export const normalizeSearchBarQuery = (query?: Query): SearchBarQuery | undefined => {
  if (!query || typeof query.query !== 'string') {
    return undefined;
  }
  const text = query.query.trim();
  const { language } = query;
  if (text === '' || (language !== 'kuery' && language !== 'lucene')) {
    return undefined;
  }
  return { language, query: text };
};
