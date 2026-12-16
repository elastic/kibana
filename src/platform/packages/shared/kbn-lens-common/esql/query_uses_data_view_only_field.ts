/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { escapeRegExp } from 'lodash';
import { getKqlFieldNamesFromExpression, type Query } from '@kbn/es-query';

import type { IndexPattern } from '../types';

/** ES|QL only sees mapped fields; data view runtime and scripted fields would be missing columns. */
export const isDataViewOnlyField = (indexPattern: IndexPattern, fieldName: string): boolean => {
  const field = indexPattern.getFieldByName(fieldName);
  return Boolean(field?.runtime || field?.scripted);
};

const getDataViewOnlyFieldNames = (indexPattern: IndexPattern): string[] =>
  indexPattern.fields
    .filter((field) => isDataViewOnlyField(indexPattern, field.name))
    .map((field) => field.name);

/** KQL field selectors can contain `*` wildcards, such as `runtime_*`. */
const selectorMatchesField = (selector: string, fieldName: string): boolean =>
  selector.includes('*')
    ? new RegExp(`^${selector.split('*').map(escapeRegExp).join('.*')}$`).test(fieldName)
    : selector === fieldName;

/** Unparseable KQL yields undefined, which callers treat as "cannot verify". */
const getKqlFieldNamesOrUndefined = (queryText: string): string[] | undefined => {
  try {
    return getKqlFieldNamesFromExpression(queryText);
  } catch {
    return undefined;
  }
};

/**
 * KQL()/QSTR() run against index mappings, so filters on data-view-only fields would
 * silently match nothing. Lucene has no field extractor, so field names are matched as
 * plain substrings (errs on the side of blocking).
 */
export const queryUsesDataViewOnlyField = (
  query: Pick<Query, 'query' | 'language'> | undefined,
  indexPattern: IndexPattern
): boolean => {
  if (!query?.query) {
    return false;
  }
  const dataViewOnlyFieldNames = getDataViewOnlyFieldNames(indexPattern);
  if (dataViewOnlyFieldNames.length === 0) {
    return false;
  }
  const queryText = typeof query.query === 'string' ? query.query : JSON.stringify(query.query);
  if (query.language === 'kuery') {
    return (
      getKqlFieldNamesOrUndefined(queryText)?.some((selector) =>
        dataViewOnlyFieldNames.some((fieldName) => selectorMatchesField(selector, fieldName))
      ) ?? true
    );
  }
  return dataViewOnlyFieldNames.some((fieldName) => queryText.includes(fieldName));
};
