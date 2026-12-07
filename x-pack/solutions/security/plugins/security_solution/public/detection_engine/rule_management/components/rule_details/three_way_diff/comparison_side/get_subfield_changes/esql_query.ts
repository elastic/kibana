/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DiffableAllFields } from '@kbn/security-solution-detection-common';
import { stringifyToSortedJson } from '../utils';
import type { SubfieldChange } from '../types';

export const getSubfieldChangesForEsqlQuery = (
  oldFieldValue?: DiffableAllFields['esql_query'],
  newFieldValue?: DiffableAllFields['esql_query']
): SubfieldChange[] => {
  const changes: SubfieldChange[] = [];

  const oldQuery = stringifyToSortedJson(oldFieldValue?.query);
  const newQuery = stringifyToSortedJson(newFieldValue?.query);

  if (oldQuery !== newQuery) {
    changes.push({
      subfieldName: 'query',
      oldSubfieldValue: oldQuery,
      newSubfieldValue: newQuery,
    });
  }

  const oldLanguage = stringifyToSortedJson(oldFieldValue?.language);
  const newLanguage = stringifyToSortedJson(oldFieldValue?.language);

  if (oldLanguage !== newLanguage) {
    changes.push({
      subfieldName: 'language',
      oldSubfieldValue: oldLanguage,
      newSubfieldValue: newLanguage,
    });
  }

  return changes;
};
