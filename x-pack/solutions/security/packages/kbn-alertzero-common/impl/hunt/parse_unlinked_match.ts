/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { HuntUnlinkedMatch, HuntUnlinkedMatchValidation } from '../schemas/components/hunt.gen';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Parses a match's rows and its validation apart, so an invalid one never costs the other. */
export const parseUnlinkedMatch = (value: unknown): HuntUnlinkedMatch | undefined => {
  if (!isRecord(value)) {
    return undefined;
  }
  const { validation, ...rows } = value;
  const parsedRows = HuntUnlinkedMatch.safeParse(rows);
  const parsedValidation = HuntUnlinkedMatchValidation.safeParse(validation);
  if (!parsedRows.success && !parsedValidation.success) {
    return undefined;
  }
  return {
    ...(parsedRows.success ? parsedRows.data : {}),
    ...(parsedValidation.success ? { validation: parsedValidation.data } : {}),
  };
};
