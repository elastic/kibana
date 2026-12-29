/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EuiSelectableOption } from '@elastic/eui';

/** Returns a copy of the options sorted alphabetically by label, ignoring case. */
export const sortFilterOptionsByLabel = (
  options: readonly EuiSelectableOption[]
): EuiSelectableOption[] =>
  [...options].sort((a, b) =>
    String(a.label).localeCompare(String(b.label), undefined, { sensitivity: 'base' })
  );
