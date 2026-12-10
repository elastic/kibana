/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { chunk } from 'lodash';
import type { CoreStart } from '@kbn/core/public';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { useQuery } from '@kbn/react-query';
import {
  CHAT_ATTACHMENT_TYPE,
  GENERAL_CASES_OWNER,
  MAX_ATTACHMENT_IDS_PER_CASES_LOOKUP,
  MAX_BULK_GET_CASES,
  OBSERVABILITY_OWNER,
  OWNER_INFO,
  SECURITY_SOLUTION_OWNER,
  type CaseStatuses,
} from '@kbn/cases-plugin/common';
import type { CasesOwners, CasesPublicStart } from '@kbn/cases-plugin/public';

export interface LinkedCaseSummary {
  id: string;
  title: string;
  owner: string;
  status?: CaseStatuses;
}

export interface CaseRouteTarget {
  appId: string;
  path: string;
}

export const CASES_BY_CONVERSATION_IDS_QUERY_KEY = [
  'agenticInvestigations',
  'casesByConversationIds',
] as const;

const DEFAULT_OWNERS: readonly CasesOwners[] = [
  SECURITY_SOLUTION_OWNER,
  OBSERVABILITY_OWNER,
  GENERAL_CASES_OWNER,
];

/** Resolves the Kibana app ID and in-app path for opening a case in its owning solution. */
export const getCaseRouteTarget = (owner: string, caseId: string): CaseRouteTarget => {
  const info =
    (OWNER_INFO as Record<string, { appId: string; casesBasePath: string }>)[owner] ??
    OWNER_INFO[GENERAL_CASES_OWNER];
  return {
    appId: info.appId,
    path: `${info.casesBasePath}/${caseId}`,
  };
};

/** Returns the subset of owners for which the current user has Cases read access. */
export const getReadableCaseOwners = (
  cases: CasesPublicStart | undefined,
  owners: readonly CasesOwners[] = DEFAULT_OWNERS
): CasesOwners[] => {
  if (!cases) {
    return [];
  }
  return owners.filter((owner) => {
    const permissions = cases.helpers.canUseCases([owner]);
    return Boolean(permissions && (permissions.all || permissions.read));
  });
};

/**
 * Batch-fetches Cases that have a `chat` attachment matching any of `conversationIds`, then
 * enriches unique matched case IDs via `bulkGet` so callers receive titles and statuses.
 */
export const fetchCasesByConversationIds = async ({
  cases,
  conversationIds,
  owners,
  signal,
}: {
  cases: CasesPublicStart;
  conversationIds: readonly string[];
  owners: readonly CasesOwners[];
  signal?: AbortSignal;
}): Promise<Map<string, LinkedCaseSummary[]>> => {
  const uniqueIds = [...new Set(conversationIds.filter((id) => id.length > 0))];
  const result = new Map<string, LinkedCaseSummary[]>();

  if (uniqueIds.length === 0 || owners.length === 0) {
    return result;
  }

  const caseIdsByConversation = new Map<string, Map<string, string>>();

  await Promise.all(
    owners.map(async (owner) => {
      const batches = chunk(uniqueIds, MAX_ATTACHMENT_IDS_PER_CASES_LOOKUP);
      const responses = await Promise.all(
        batches.map((attachmentIds) =>
          cases.api.cases.getByAttachmentIds(
            {
              owner,
              type: CHAT_ATTACHMENT_TYPE,
              attachmentIds,
            },
            signal
          )
        )
      );

      for (const match of responses.flat()) {
        const ownerByCaseId =
          caseIdsByConversation.get(match.attachmentId) ?? new Map<string, string>();
        for (const caseId of match.caseIds) {
          ownerByCaseId.set(caseId, owner);
        }
        caseIdsByConversation.set(match.attachmentId, ownerByCaseId);
      }
    })
  );

  const uniqueCaseIds = [
    ...new Set([...caseIdsByConversation.values()].flatMap((map) => [...map.keys()])),
  ];

  if (uniqueCaseIds.length === 0) {
    return result;
  }

  const detailsById = new Map<string, LinkedCaseSummary>();
  try {
    const bulkResponses = await Promise.all(
      chunk(uniqueCaseIds, MAX_BULK_GET_CASES).map((ids) =>
        cases.api.cases.bulkGet({ ids }, signal)
      )
    );
    for (const bulk of bulkResponses) {
      for (const item of bulk.cases) {
        detailsById.set(item.id, {
          id: item.id,
          title: item.title,
          owner: item.owner,
          status: item.status,
        });
      }
    }
  } catch {
    // Fall back to case IDs when bulk metadata enrichment fails.
  }

  for (const [conversationId, ownerByCaseId] of caseIdsByConversation.entries()) {
    const summaries: LinkedCaseSummary[] = [];
    for (const [caseId, fallbackOwner] of ownerByCaseId.entries()) {
      summaries.push(
        detailsById.get(caseId) ?? {
          id: caseId,
          title: caseId,
          owner: fallbackOwner,
        }
      );
    }
    if (summaries.length > 0) {
      result.set(conversationId, summaries);
    }
  }

  return result;
};

export interface UseCasesByConversationIdsOptions {
  conversationIds: readonly string[];
  owners?: readonly CasesOwners[];
  enabled?: boolean;
}

const EMPTY_CASES_MAP: ReadonlyMap<string, readonly LinkedCaseSummary[]> = new Map();

/**
 * Batch-resolves Cases linked via `chat` attachment to the given conversation IDs.
 * Automatically disables itself when the Cases plugin is absent or the user lacks read access.
 */
export const useCasesByConversationIds = ({
  conversationIds,
  owners = DEFAULT_OWNERS,
  enabled = true,
}: UseCasesByConversationIdsOptions): {
  casesByConversationId: ReadonlyMap<string, readonly LinkedCaseSummary[]>;
  isLoading: boolean;
} => {
  const { cases } = useKibana<CoreStart & { cases?: CasesPublicStart }>().services;

  const sortedIds = useMemo(
    () => [...new Set(conversationIds.filter((id) => id.length > 0))].sort(),
    [conversationIds]
  );

  const readableOwners = useMemo(() => getReadableCaseOwners(cases, owners), [cases, owners]);
  const ownerKey = readableOwners.join(',');

  const isQueryEnabled =
    enabled && Boolean(cases) && sortedIds.length > 0 && readableOwners.length > 0;

  const { data, isLoading } = useQuery({
    queryKey: [...CASES_BY_CONVERSATION_IDS_QUERY_KEY, ownerKey, sortedIds],
    queryFn: ({ signal }) =>
      fetchCasesByConversationIds({
        cases: cases!,
        conversationIds: sortedIds,
        owners: readableOwners,
        signal,
      }),
    enabled: isQueryEnabled,
    keepPreviousData: true,
    staleTime: 30_000,
    retry: false,
  });

  return {
    casesByConversationId: data ?? EMPTY_CASES_MAP,
    isLoading: isQueryEnabled && isLoading,
  };
};
