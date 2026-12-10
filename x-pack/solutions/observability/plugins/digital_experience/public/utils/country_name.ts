/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const regionNames = (() => {
  try {
    return new Intl.DisplayNames(undefined, { type: 'region' });
  } catch {
    // A browser without `Intl.DisplayNames` shows the codes.
    return undefined;
  }
})();

/** The name of a country in the browser's language, e.g. "Germany" for `DE`; the code when it has none. */
export const countryName = (isoCode: string): string => {
  try {
    return regionNames?.of(isoCode) ?? isoCode;
  } catch {
    // Not a region code, which `of` rejects.
    return isoCode;
  }
};
