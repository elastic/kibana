/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DataTableRecord } from '@kbn/discover-utils';
import { flattenObject } from '@kbn/object-utils';
import { SOURCE_COLUMN } from '../constants';
import type { Exemplar } from '../types';

/** The exemplar document as stored in Elasticsearch, so every tab shows the same fields. */
export const getExemplarRecord = ({ fields }: Exemplar): DataTableRecord => {
  const doc = (fields[SOURCE_COLUMN] ?? fields) as Record<string, unknown>;
  return { id: 'exemplar', raw: doc, flattened: flattenObject(doc) };
};
