/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ESQLColumn, ESQLSearchResponse } from '@kbn/es-types';
import { DESCRIBE_COLUMNS } from '@kbn/esql-language';

/**
 * Reads the response of `<query> | DESCRIBE`, which has one row per column of the query, as the columns
 * `_query` returns for that query. What a row says besides the name and the types is the column's `_meta`.
 */
export const getColumnsFromDescribeResponse = ({
  columns,
  values,
}: Pick<ESQLSearchResponse, 'columns' | 'values'>): ESQLColumn[] => {
  const keys = columns.map(({ name }) => name);

  return values.map((row) => {
    const {
      [DESCRIBE_COLUMNS.name]: name,
      [DESCRIBE_COLUMNS.type]: type,
      [DESCRIBE_COLUMNS.originalTypes]: originalTypes,
      [DESCRIBE_COLUMNS.suggestedCast]: suggestedCast,
      ...rest
    } = Object.fromEntries(keys.map((key, index) => [key, row[index]]));
    const meta = Object.fromEntries(Object.entries(rest).filter(([, value]) => value != null));

    return {
      name: String(name),
      type: String(type),
      // A single original type is a plain value, several are a list.
      ...(originalTypes != null && {
        original_types: (Array.isArray(originalTypes) ? originalTypes : [originalTypes]).map(
          String
        ),
      }),
      ...(typeof suggestedCast === 'string' && { suggested_cast: suggestedCast }),
      ...(Object.keys(meta).length > 0 && { _meta: meta }),
    };
  });
};
