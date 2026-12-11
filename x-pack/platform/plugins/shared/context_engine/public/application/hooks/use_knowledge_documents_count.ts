/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { RELATIONSHIP_KI_TYPE } from '../../../common/dreaming';
import type { KiStatus } from '../../../common/ki_lifecycle_status';
import { useKiTypeCounts } from './use_ki_type_counts';

/** The tree's default filter, so the count and the tree share one request. */
export const KNOWLEDGE_DOCUMENTS_COUNT_STATUS: readonly KiStatus[] = ['active'];

/**
 * How many Knowledge documents the tree lists with its default filter: active documents, typed
 * or not, without relationships. The tab badge and the Overview show this number.
 */
export const useKnowledgeDocumentsCount = (aiIndexId: string) => {
  const typeCounts = useKiTypeCounts({ aiIndexId, status: KNOWLEDGE_DOCUMENTS_COUNT_STATUS });
  const relationships =
    typeCounts.data?.types?.find(({ type }) => type === RELATIONSHIP_KI_TYPE)?.count ?? 0;
  return {
    total: Math.max(0, (typeCounts.data?.total ?? 0) - relationships),
    isLoading: typeCounts.isLoading,
    error: typeCounts.error ?? undefined,
    refetch: typeCounts.refetch,
  };
};
