/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The columns a table shows before the user picks any: the type's declared default columns in
 * declared order, skipping those the response lacks, or every shown column in response order
 * when the type declares none or none of them is in the response.
 */
export const getDefaultVisibleColumns = (
  defaultColumns: readonly string[] | undefined,
  shownColumns: readonly string[]
): string[] => {
  const shown = new Set(shownColumns);
  const declared = (defaultColumns ?? []).filter((name) => shown.has(name));
  return declared.length > 0 ? declared : [...shownColumns];
};
