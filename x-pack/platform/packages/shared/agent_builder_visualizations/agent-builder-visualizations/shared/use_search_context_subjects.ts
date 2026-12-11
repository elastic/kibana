/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useState } from 'react';
import { BehaviorSubject } from 'rxjs';
import type { Filter, Query } from '@kbn/es-query';
import type { SearchContext } from './get_search_context';

/** Publishes the query and filters to an embeddable's parent API, and keeps them in step with `searchContext`. */
export const useSearchContextSubjects = (searchContext: SearchContext | undefined) => {
  const [query$] = useState(() => new BehaviorSubject<Query | undefined>(searchContext?.query));
  const [filters$] = useState(
    () => new BehaviorSubject<Filter[] | undefined>(searchContext?.filters)
  );

  useEffect(() => {
    query$.next(searchContext?.query);
    filters$.next(searchContext?.filters);
  }, [searchContext, query$, filters$]);

  useEffect(
    () => () => {
      query$.complete();
      filters$.complete();
    },
    [query$, filters$]
  );

  return { query$, filters$ };
};
