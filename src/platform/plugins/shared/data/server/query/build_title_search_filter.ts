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
 * Builds the KQL filter used to search saved query titles. Every word must match, either as a
 * substring (wildcard) or as an analyzed phrase.
 *
 * The title is a `text` field, so it is stored as analyzer tokens, but a wildcard is not analyzed.
 * For scripts the standard analyzer splits into one token per character (Han, Hiragana), the
 * wildcard can never match, while a quoted value is analyzed the same way as the title and
 * matches. Matching either one keeps substring search working and does not depend on knowing
 * how each script is tokenized.
 *
 * Returns `undefined` when the search has nothing searchable, such as punctuation only.
 */
export const buildTitleSearchFilter = (search: string): string | undefined => {
  const cleanedSearch = search.normalize('NFC').replace(NOT_SEARCHABLE, ' ').trim();
  if (!cleanedSearch.length) return undefined;

  // The cleaned search only has letters, digits, combining marks and `_`, so nothing needs KQL
  // escaping. Standalone and/or/not words are not read as operators because each term is a wildcard.
  const expression = cleanedSearch
    .split(/\s+/)
    .map((term) => `(*${term}* OR "${escapeQuotes(term)}")`)
    .join(' AND ');

  return `query.attributes.title:(${expression})`;
};
