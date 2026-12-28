/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FetchedDocument, FetchSourceDocumentsResult } from '../fetch_source_documents';
import * as i18n from '../../translations';

/**
 * Finds the ES|QL rows whose _id has no document in the source document search. Their alerts are
 * created from the ES|QL columns only. Returns placeholder documents without a timestamp, so the
 * rows are excluded from the next pages of this run like rows with a source document, but not
 * from later runs. The search failures are reported only when they left some row without a
 * source document.
 */
export const findEventsWithoutSourceDocument = ({
  results,
  sourceSearch: { documents, timedOut, searchErrors, searchWarnings },
  isRuleAggregating,
}: {
  results: Array<Record<string, string>>;
  sourceSearch: FetchSourceDocumentsResult;
  isRuleAggregating: boolean;
}): {
  eventIds: string[];
  placeholderDocuments: Record<string, FetchedDocument[]>;
  warningMessages: string[];
} => {
  // aggregating queries do not search for source documents
  if (isRuleAggregating) {
    return { eventIds: [], placeholderDocuments: {}, warningMessages: [] };
  }

  const placeholderDocuments: Record<string, FetchedDocument[]> = Object.fromEntries(
    results
      .filter(({ _id }) => _id && !documents[_id])
      .map(({ _id, _index }): [string, FetchedDocument[]] => [
        _id,
        [{ _id, _index: _index ?? '', fields: undefined, _source: undefined, _version: undefined }],
      ])
  );

  const eventIds = Object.keys(placeholderDocuments);
  // a failure on an index that holds none of the events must not mark every run as a partial failure
  if (eventIds.length === 0) {
    return { eventIds, placeholderDocuments, warningMessages: [] };
  }

  const warningMessages: string[] = [];
  if (searchErrors.length > 0) {
    warningMessages.push(i18n.ESQL_SOURCE_DOCUMENTS_SHARD_FAILURE_MESSAGE(searchErrors.join(', ')));
  }
  if (timedOut) {
    warningMessages.push(i18n.ESQL_SOURCE_DOCUMENTS_TIMED_OUT_MESSAGE);
  }
  warningMessages.push(...searchWarnings);

  return { eventIds, placeholderDocuments, warningMessages };
};

/**
 * Returns the run warning for the alerts created without a source document. It lists at most
 * maxSignals event ids, the most alerts a run can create.
 */
export const getSourceDocumentsNotFoundWarnings = (
  eventIds: Set<string>,
  maxSignals: number
): string[] => {
  if (eventIds.size === 0) {
    return [];
  }
  const listedIds = [...eventIds].slice(0, maxSignals).join(', ');
  return [i18n.ESQL_SOURCE_DOCUMENTS_NOT_FOUND_MESSAGE(eventIds.size, listedIds)];
};
