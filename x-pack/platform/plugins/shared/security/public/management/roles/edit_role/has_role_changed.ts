/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual, mapValues, omitBy } from 'lodash';

import type { Role } from '../../../../common';

const isBlank = (value: unknown) =>
  value == null ||
  value === '' ||
  (Array.isArray(value) && value.length === 0) ||
  (typeof value === 'object' && !Array.isArray(value) && Object.keys(value!).length === 0);

const UNRESTRICTED_FIELD_SECURITY = { grant: ['*'] };

/**
 * Puts a role into a shape that can be compared for equality:
 *
 * - Privilege lists are sets, but the form appends to them as the user makes selections, so the
 *   same set of privileges can come back in a different order (e.g. after removing a cluster
 *   privilege and adding it back). String arrays are therefore sorted.
 * - The form fills in blank values as the user interacts with it — clearing the description leaves
 *   `undefined` where the role had `''`, an untouched index privilege has empty `names` and
 *   `privileges` — none of which are changes. Blank values are therefore dropped.
 * - Enabling field level security on an index privilege grants `*` by default, which is the same
 *   access as having no field security. That default is therefore dropped too.
 */
const normalize = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    const items = value.map(normalize);
    return items.every((item) => typeof item === 'string')
      ? [...(items as string[])].sort()
      : items;
  }

  if (value && typeof value === 'object') {
    return omitBy(mapValues(value as Record<string, unknown>, normalize), (entry, key) => {
      // Granting `*` with no exceptions is the same unrestricted access as no field security.
      if (key === 'field_security' && isEqual(entry, UNRESTRICTED_FIELD_SECURITY)) {
        return true;
      }
      // An explicitly empty FLS grant means no fields, rather than unrestricted access.
      return !(key === 'grant' && Array.isArray(entry)) && isBlank(entry);
    });
  }

  return value;
};

/**
 * Determines whether the user has made any changes to the role they are editing, ignoring the
 * values that the form fills in on their behalf.
 */
export const hasRoleChanged = (initialRole: Role, role: Role): boolean =>
  !isEqual(normalize(initialRole), normalize(role));
