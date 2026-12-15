/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { buildEsQuery, KQLSyntaxError } from '@kbn/es-query';
import { InventoryRequestError } from '../../inventory/errors/inventory_request_error';

export interface SearchBarQuery {
  language: 'kuery' | 'lucene';
  query: string;
}

export const toSearchBarQueryFilter = ({
  language,
  query,
}: SearchBarQuery): estypes.QueryDslQueryContainer | undefined => {
  if (query.trim() === '') {
    return undefined;
  }
  try {
    return buildEsQuery(undefined, [{ language, query }], [], {
      allowLeadingWildcards: true,
    }) as estypes.QueryDslQueryContainer;
  } catch (error) {
    if (error instanceof KQLSyntaxError) {
      const reason = error.message.split('\n')[0];
      throw new InventoryRequestError(`The query is not valid KQL: ${reason}`);
    }
    throw error;
  }
};
