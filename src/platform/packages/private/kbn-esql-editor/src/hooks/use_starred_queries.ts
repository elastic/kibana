/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useEffect, useState } from 'react';
import { EsqlStarredQueriesService } from '../editor_footer/esql_starred_queries_service';

type UseStarredQueriesParams = Parameters<typeof EsqlStarredQueriesService.initialize>[0] & {
  /** The query to check against the starred queries. */
  trimmedQuery: string;
};

/** Loads the starred queries service and tracks whether the current query is starred. */
export const useStarredQueries = ({
  http,
  userProfile,
  usageCollection,
  storage,
  trimmedQuery,
}: UseStarredQueriesParams) => {
  const [starredQueriesService, setStarredQueriesService] =
    useState<EsqlStarredQueriesService | null>(null);
  const [isCurrentQueryStarred, setIsCurrentQueryStarred] = useState(false);

  useEffect(() => {
    let isMounted = true;
    const initializeStarredQueriesService = async () => {
      const service = await EsqlStarredQueriesService.initialize({
        http,
        userProfile,
        usageCollection,
        storage,
      });
      if (isMounted) {
        setStarredQueriesService(service ?? null);
      }
    };

    initializeStarredQueriesService();

    return () => {
      isMounted = false;
    };
  }, [http, userProfile, storage, usageCollection]);

  useEffect(() => {
    if (!starredQueriesService) {
      setIsCurrentQueryStarred(false);
      return;
    }

    const updateStarredState = () => {
      setIsCurrentQueryStarred(
        Boolean(trimmedQuery) && starredQueriesService.checkIfQueryIsStarred(trimmedQuery)
      );
    };

    updateStarredState();
    const subscription = starredQueriesService.queries$.subscribe(() => {
      updateStarredState();
    });

    return () => subscription.unsubscribe();
  }, [starredQueriesService, trimmedQuery]);

  return { starredQueriesService, isCurrentQueryStarred, setIsCurrentQueryStarred };
};
