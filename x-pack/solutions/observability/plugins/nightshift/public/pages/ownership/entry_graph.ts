/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { useTeams } from '../../data/ownership/use_ownership';
import { buildKnowledgeGraph } from '../knowledge/wiki/knowledge_graph';
import { useWikiPages } from '../knowledge/wiki/use_wiki';

/** The wiki's graph, for a flyout that opens a wiki entry outside the wiki. */
export const useEntryGraph = () => {
  const { data } = useWikiPages();
  const { data: ownership } = useTeams();
  return useMemo(
    () =>
      buildKnowledgeGraph({
        pages: data?.pages ?? [],
        teams: ownership?.teams ?? [],
        serviceCounts: [],
      }),
    [data, ownership]
  );
};
