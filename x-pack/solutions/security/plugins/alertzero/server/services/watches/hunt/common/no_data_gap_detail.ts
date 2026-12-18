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
