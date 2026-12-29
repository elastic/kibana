/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  INVESTIGATION_ASSIGNEE_NONE,
  INVESTIGATION_SEVERITY_NONE,
} from '@kbn/agentic-investigations-plugin/common/investigations/constants';
import type { InvestigationFacets } from '@kbn/agentic-investigations-plugin/common/investigations/investigation';
import { SEVERITY_LABELS } from '@kbn/agentic-investigations-common';
import type { FilterOption } from './multi_select_filter';
import { ASSIGNEE_ME, QUEUE_STATUSES, type QueueFilters, type QueueStatus } from './queue_state';
import { compareProposalCategories, getProposalCategoryLabel } from './to_investigation_row';
import { FILTERS, SEVERITY_NOT_SET, STATUS_LABELS } from './translations';

/** Option keys of the pending-proposals filter that are not categories. */
export const PENDING_ANY = '__any__';
export const PENDING_NONE = '__none__';

/** Most severe first, the order a user scans for. */
const SEVERITY_ORDER = ['critical', 'high', 'medium', 'low'] as const;

/** The facets count running investigations apart; they are open. */
const toStatusCount = (status: QueueStatus, facets?: InvestigationFacets): number | undefined => {
  if (!facets) {
    return undefined;
  }
  return status === 'open' ? facets.status.open + facets.status.in_progress : facets.status.closed;
};

export const getStatusOptions = (facets?: InvestigationFacets): FilterOption[] =>
  QUEUE_STATUSES.map((status: QueueStatus) => ({
    key: status,
    label: STATUS_LABELS[status],
    count: toStatusCount(status, facets),
  }));

export const getSeverityOptions = (facets?: InvestigationFacets): FilterOption[] => [
  ...SEVERITY_ORDER.map((severity) => ({
    key: severity,
    label: SEVERITY_LABELS[severity],
    count: facets?.severity[severity],
  })),
  {
    key: INVESTIGATION_SEVERITY_NONE,
    label: SEVERITY_NOT_SET,
    count: facets?.severity[INVESTIGATION_SEVERITY_NONE],
  },
];

/**
 * "Any" and "none" first, then every category that has a count or is selected, so a selected
 * category stays visible to be cleared once nothing matches it.
 */
export const getPendingProposalOptions = (
  selectedCategories: readonly string[],
  facets?: InvestigationFacets
): FilterOption[] => {
  const categories = Array.from(
    new Set([...Object.keys(facets?.proposal_category ?? {}), ...selectedCategories])
  ).sort(compareProposalCategories);

  return [
    {
      key: PENDING_ANY,
      label: FILTERS.anyPendingProposal,
      count: facets?.has_pending_proposal.yes,
    },
    { key: PENDING_NONE, label: FILTERS.noPendingProposal, count: facets?.has_pending_proposal.no },
    ...categories.map((category) => ({
      key: category,
      label: getProposalCategoryLabel(category),
      count: facets ? (facets.proposal_category[category] ?? 0) : undefined,
    })),
  ];
};

export const getPendingProposalSelection = ({
  hasPendingProposal,
  proposalCategory,
}: Pick<QueueFilters, 'hasPendingProposal' | 'proposalCategory'>): string[] => [
  ...(hasPendingProposal === true ? [PENDING_ANY] : []),
  ...(hasPendingProposal === false ? [PENDING_NONE] : []),
  ...proposalCategory,
];

/**
 * Turns the checklist back into filters. "No pending proposals" contradicts the other options, so
 * whichever side was checked last wins and the other is cleared.
 */
export const toPendingProposalFilters = (
  next: readonly string[],
  previous: Pick<QueueFilters, 'hasPendingProposal' | 'proposalCategory'>
): Pick<QueueFilters, 'hasPendingProposal' | 'proposalCategory'> => {
  const proposalCategory = next.filter((key) => key !== PENDING_ANY && key !== PENDING_NONE);
  const wantsNone = next.includes(PENDING_NONE);
  const wantsAny = next.includes(PENDING_ANY);

  if (wantsNone && previous.hasPendingProposal !== false) {
    return { hasPendingProposal: false, proposalCategory: [] };
  }
  if (wantsNone && (wantsAny || proposalCategory.length > 0)) {
    return { hasPendingProposal: wantsAny ? true : undefined, proposalCategory };
  }
  return {
    hasPendingProposal: wantsNone ? false : wantsAny ? true : undefined,
    proposalCategory,
  };
};

/**
 * Every entity that has investigations under the other filters or is selected, the most
 * investigated first. A selected entity stays listed to be cleared once nothing matches it.
 */
export const getEntityOptions = (
  selected: readonly string[],
  facets?: InvestigationFacets
): FilterOption[] => {
  const counts: Record<string, number> = facets?.entity ?? {};
  const countOf = (entity: string): number => (Object.hasOwn(counts, entity) ? counts[entity] : 0);

  return Array.from(new Set([...Object.keys(counts), ...selected]))
    .sort((left, right) => countOf(right) - countOf(left) || left.localeCompare(right))
    .map((entity) => ({
      key: entity,
      label: entity,
      count: facets ? countOf(entity) : undefined,
    }));
};

export interface AssigneeProfile {
  uid: string;
  name: string;
}

/**
 * "Assigned to me" and "Unassigned" first, then every user who has investigations under the other
 * filters or is selected. The viewing user appears once, as the `me` option.
 */
export const getAssigneeOptions = ({
  selected,
  facets,
  profiles,
  currentUser,
}: {
  selected: readonly string[];
  facets?: InvestigationFacets;
  profiles: readonly AssigneeProfile[];
  /** Absent when the viewing user has no profile, which leaves "Assigned to me" out. */
  currentUser?: AssigneeProfile;
}): FilterOption[] => {
  const names = new Map(profiles.map(({ uid, name }) => [uid, name]));
  const uids = Array.from(new Set([...Object.keys(facets?.assignee ?? {}), ...selected])).filter(
    (uid) => uid !== INVESTIGATION_ASSIGNEE_NONE && uid !== ASSIGNEE_ME && uid !== currentUser?.uid
  );
  const countOf = (uid: string) => (facets ? (facets.assignee[uid] ?? 0) : undefined);

  return [
    ...(currentUser
      ? [
          {
            key: ASSIGNEE_ME,
            label: FILTERS.you(currentUser.name),
            count: countOf(currentUser.uid),
          },
        ]
      : []),
    {
      key: INVESTIGATION_ASSIGNEE_NONE,
      label: FILTERS.unassigned,
      count: countOf(INVESTIGATION_ASSIGNEE_NONE),
    },
    ...uids
      .map((uid) => ({
        key: uid,
        label: names.get(uid) ?? FILTERS.unknownUser,
        count: countOf(uid),
      }))
      .sort((left, right) => left.label.localeCompare(right.label)),
  ];
};

/** The viewing user's own uid reads as `me`, so they are one option whichever way they were named. */
export const toAssigneeSelection = (
  assignees: readonly string[],
  currentUserUid?: string
): string[] =>
  Array.from(
    new Set(assignees.map((assignee) => (assignee === currentUserUid ? ASSIGNEE_ME : assignee)))
  );
