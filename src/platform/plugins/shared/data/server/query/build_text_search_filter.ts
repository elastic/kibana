/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { escapeQuotes } from '@kbn/es-query';

const NOT_SEARCHABLE = /[^\p{L}\p{N}\p{M}_]+/gu;

/**
 * Builds a KQL filter that searches a `text` field. Every word must match, either as a substring
 * (wildcard) or as an analyzed phrase.
 *
 * The field is a `text` field, so it is stored as analyzer tokens, but a wildcard is not analyzed.
 * For scripts the standard analyzer splits into one token per character (Han, Hiragana), the
 * wildcard can never match, while a quoted value is analyzed the same way as the field and
 * matches. Matching either one keeps substring search working and does not depend on knowing
 * how each script is tokenized.
 *
 * Returns `undefined` when the search has nothing searchable, such as punctuation only.
 */
export const buildTextSearchFilter = ({
  field,
  search,
}: {
  /** Fully qualified KQL field, such as `query.attributes.title`. */
  field: string;
  search: string;
}): string | undefined => {
  const cleanedSearch = search.replace(NOT_SEARCHABLE, ' ').trim();
  if (!cleanedSearch.length) return undefined;

  // The analyzer does not normalize Unicode, so a value stored decomposed (NFD) and one stored
  // precomposed (NFC) have different tokens. Each word is searched in both forms; for most words
  // (ASCII, or no combining marks involved) the two forms are identical and only one is used.
  const expression = cleanedSearch
    .split(/\s+/)
    .map((term) => {
      const forms = [...new Set([term.normalize('NFC'), term.normalize('NFD')])];
      const clauses = forms.map((form) => `*${form}* OR "${escapeQuotes(form)}"`);
      return `(${clauses.join(' OR ')})`;
    })
    .join(' AND ');

  return `${field}:(${expression})`;
};
