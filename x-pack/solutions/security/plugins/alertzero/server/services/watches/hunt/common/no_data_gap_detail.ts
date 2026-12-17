/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const CHECKED_SEPARATOR = '. Checked: ';

/** The detail of a `no_data_for_technology` gap: the technology, then what was checked. */
export const buildNoDataGapDetail = (technology: string, checked: readonly string[]): string =>
  `${technology}${CHECKED_SEPARATOR}${checked.join('; ')}.`;

/** Splits a `no_data_for_technology` gap detail back into the technology and what was checked. */
export const parseNoDataGapDetail = (
  detail: string
): { technology: string; checked: string } | undefined => {
  const at = detail.indexOf(CHECKED_SEPARATOR);
  return at === -1
    ? undefined
    : {
        technology: detail.slice(0, at),
        checked: detail.slice(at + CHECKED_SEPARATOR.length),
      };
};
