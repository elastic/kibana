/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { estypes } from '@elastic/elasticsearch';
import { useHomeServices } from '../context';
import type { SearchRequestBody } from '../components/upload_file/search/search_utils';
import { getErrorMessage } from '../components/upload_file/search/search_utils';

export interface IndexSearch {
  isSearching: boolean;
  response: estypes.SearchResponse | null;
  /** The field the current response was searched on. */
  searchedField: string | undefined;
  error: string | null;
  runSearch: (requestBody: SearchRequestBody, field: string) => Promise<void>;
}

/** Runs searches against the index, cancelling any search still in flight. */
export const useIndexSearch = (index: string): IndexSearch => {
  const { data } = useHomeServices();
  const [isSearching, setIsSearching] = useState(false);
  const [response, setResponse] = useState<estypes.SearchResponse | null>(null);
  const [searchedField, setSearchedField] = useState<string | undefined>();
  const [error, setError] = useState<string | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortControllerRef.current?.abort(), []);

  const runSearch = useCallback(
    async (requestBody: SearchRequestBody, field: string) => {
      abortControllerRef.current?.abort();
      const abortController = new AbortController();
      abortControllerRef.current = abortController;

      setIsSearching(true);
      setError(null);
      try {
        const { rawResponse } = await data.search.dsl(
          { index, ...requestBody },
          { abortSignal: abortController.signal }
        );
        if (abortController.signal.aborted) {
          return;
        }
        setResponse(rawResponse);
        setSearchedField(field);
      } catch (searchError) {
        if (abortController.signal.aborted) {
          return;
        }
        setResponse(null);
        setError(getErrorMessage(searchError));
      } finally {
        if (!abortController.signal.aborted) {
          setIsSearching(false);
        }
      }
    },
    [data, index]
  );

  return { isSearching, response, searchedField, error, runSearch };
};
