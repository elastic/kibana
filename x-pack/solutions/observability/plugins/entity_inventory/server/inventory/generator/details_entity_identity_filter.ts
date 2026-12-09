/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { quoteIdentifier } from './esql_syntax';
import type { NamedParams } from '../../../common';

/** One requested entity: identity field to its raw value; a null or missing field is absent. */
export type EntityIdentity = Readonly<Record<string, string | number | boolean | null>>;

/** What {@link buildDetailsEntityIdentityFilter} turns the requested entities into. */
export interface DetailsEntityIdentityFilter {
  filter: string;
  params: NamedParams;
}

/**
 * Returns the `WHERE` filter that matches any of `entities`: per entity its identity fields joined
 * with `AND` (`field == ?id_<entityIndex>_<fieldIndex>`, or `field IS NULL` for a null or missing
 * value), the entities joined with `OR`; values are returned in `params`.
 */
export const buildDetailsEntityIdentityFilter = (
  groupingFields: readonly string[],
  entities: readonly EntityIdentity[]
): DetailsEntityIdentityFilter => {
  const params: NamedParams = [];
  const entityConditions = entities.map((entity, entityIndex) => {
    const fieldConditions = groupingFields.map((field, fieldIndex) => {
      const fieldValue = Object.hasOwn(entity, field) ? entity[field] : null;
      if (fieldValue === null) {
        return `${quoteIdentifier(field)} IS NULL`;
      }
      const paramName = `id_${entityIndex}_${fieldIndex}`;
      params.push({ [paramName]: fieldValue });
      return `${quoteIdentifier(field)} == ?${paramName}`;
    });
    return `(${fieldConditions.join(' AND ')})`;
  });
  return { filter: `(${entityConditions.join(' OR ')})`, params };
};
