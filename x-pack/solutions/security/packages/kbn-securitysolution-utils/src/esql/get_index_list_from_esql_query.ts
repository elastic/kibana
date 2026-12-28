/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getIndexPatternFromESQLQuery } from '@kbn/esql-utils';
import { getIndexListFromEqlSourceQuery, isEqlSourceQuery } from './eql_source_command';

/**
 * parses ES|QL query and returns array of indices
 */
export const getIndexListFromEsqlQuery = (query: string | undefined): string[] => {
  if (isEqlSourceQuery(query)) {
    return getIndexListFromEqlSourceQuery(query);
  }

  try {
    const indexString = getIndexPatternFromESQLQuery(query);

    return getIndexListFromIndexString(indexString);
  } catch (e) {
    return [];
  }
};

/**
 * transforms sting of indices, separated by commas to array
 * index*, index2* => [index*, index2*]
 */
export const getIndexListFromIndexString = (indexString: string | undefined): string[] => {
  if (!indexString) {
    return [];
  }
  return indexString.split(',').map((index) => index.trim());
};
