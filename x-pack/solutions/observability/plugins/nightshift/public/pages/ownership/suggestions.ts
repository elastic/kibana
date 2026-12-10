/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  teamSlug,
  type OwnershipTeam,
  type ServiceRecord,
} from '@kbn/nightshift-investigations-plugin/common';
import {
  serviceReviewItems,
  serviceState,
  teamReviewItems,
  type ReviewItem,
} from './ownership_model';

/**
 * What waits for a person, as the flyouts show it: each suggestion attached to the field it is
 * about (owner, kind, Slack ...), so a field row can show an icon and a detail flyout can say what
 * it is. Pure, built from the review items the lists already use.
 */

/** The query parameter that shows a suggestion's detail in place of the main flyout's body. */
export const SUGGESTION_FLYOUT_PARAM = 'suggestion';

export interface SuggestionView {
  /** What the URL holds: the suggestion's id, or one made from the team or service it names. */
  key: string;
  /** The record the answer is sent to. */
  entity: 'team' | 'service';
  objectId: string;
  /** `owner`, `kind`, `telemetry_names`, `slack_channel` ..., or `services` for a team's own. */
  field: string;
  current?: string;
  suggested: string;
  /** The team named, when the value is a team (an owner), so it can link to it. */
  team?: { slug: string; name: string };
  source?: string;
  evidence?: string;
  /** The system the evidence was read in (`github`, `pagerduty`...), when the source named it. */
  evidenceSource?: string;
  /** A link to the evidence in its system, when the source sent one. */
  url?: string;
  seenAt?: string;
  /** Another value is there already, so the answer is "keep current" rather than "dismiss". */
  differs: boolean;
  item: ReviewItem;
}

/**
 * A suggested service with no owner has one decision, Confirm in the header, so its own
 * "suggested service" item is left out. A suggested owner is always kept, on Owner: it is a
 * suggestion with evidence a person can read, and accepting it confirms the owner link, the
 * service and the team.
 */
export const serviceItemsBesidesConfirm = (service: ServiceRecord): ReviewItem[] => {
  const items = serviceReviewItems(service);
  const own = items.filter(({ kind }) => kind === 'suggested_service');
  return serviceState(service) !== 'confirmed'
    ? items.filter((item) => !own.includes(item))
    : items;
};

const viewOf = (item: ReviewItem, ownerOf: 'service' | 'team'): SuggestionView | undefined => {
  switch (item.kind) {
    case 'field':
      return {
        key: item.suggestion.id,
        entity: item.entity,
        objectId: item.id,
        field: item.field,
        current: item.current,
        suggested: item.suggestion.value,
        source: item.suggestion.source,
        evidence: item.suggestion.evidence ?? item.suggestion.summary,
        evidenceSource: item.suggestion.evidence_source,
        url: item.suggestion.url,
        seenAt: item.suggestion.seen_at,
        differs: Boolean(item.current),
        item,
      };
    case 'owner_move':
      return {
        key: item.suggestion.id,
        entity: 'service',
        objectId: item.service,
        field: 'owner',
        current: item.from || undefined,
        suggested: item.to,
        team: { slug: teamSlug(item.to), name: item.to },
        source: item.suggestion.source,
        evidence: item.suggestion.evidence,
        seenAt: item.suggestion.seen_at,
        differs: Boolean(item.from),
        item,
      };
    case 'new_service':
      // On a service this is a team suggested as its owner; on a team, a service suggested as its own.
      return ownerOf === 'service'
        ? {
            key: `owner:${item.team}`,
            entity: 'service',
            objectId: item.service,
            field: 'owner',
            suggested: item.teamName,
            team: { slug: item.team, name: item.teamName },
            source: item.source,
            differs: false,
            item,
          }
        : {
            key: `service:${item.service}`,
            entity: 'service',
            objectId: item.service,
            field: 'services',
            suggested: item.service,
            source: item.source,
            differs: false,
            item,
          };
    case 'suggested_service':
      return {
        key: `service:${item.service}`,
        entity: 'service',
        objectId: item.service,
        // The record itself: its one decision is Confirm in the header, not a field.
        field: 'self',
        suggested: item.service,
        source: item.source,
        differs: false,
        item,
      };
  }
};

/**
 * A service's suggestions, with the current owner filled in on the owner ones. A suggested owner
 * carries what its source saw (the owner observation), so the person can read why before
 * accepting.
 */
export const serviceSuggestions = (service: ServiceRecord): SuggestionView[] =>
  serviceItemsBesidesConfirm(service)
    .map((item) => viewOf(item, 'service'))
    .filter((view): view is SuggestionView => Boolean(view))
    .map((view) => {
      if (view.field !== 'owner') {
        return view;
      }
      const isThePendingOwner =
        view.item.kind === 'new_service' && view.team?.slug === service.owner?.team;
      const seen = isThePendingOwner ? service.meta?.owner?.observation : undefined;
      const withEvidence: SuggestionView = seen
        ? {
            ...view,
            source: seen.source,
            evidence: seen.evidence ?? seen.summary,
            evidenceSource: seen.evidence_source,
            url: seen.url,
            seenAt: seen.seen_at,
          }
        : view;
      // The owner being suggested is not "current": it is not confirmed yet.
      return withEvidence.current === undefined && service.owner && !isThePendingOwner
        ? {
            ...withEvidence,
            current: service.owner.name,
            differs: service.owner.team !== withEvidence.team?.slug,
          }
        : withEvidence;
    });

/**
 * A team's suggestions: values for its own fields, and moves of its services (away, or to it).
 * Its suggested services are the rows of its Services section, so they are `services`.
 */
export const teamSuggestions = (
  team: OwnershipTeam,
  allTeams: readonly OwnershipTeam[] = []
): SuggestionView[] =>
  teamReviewItems(team, allTeams)
    .map((item) => viewOf(item, 'team'))
    .filter((view): view is SuggestionView => Boolean(view));

export const suggestionsForField = (views: readonly SuggestionView[], field: string) =>
  views.filter((view) => view.field === field);

export const findSuggestion = (views: readonly SuggestionView[], key: string | null | undefined) =>
  views.find((view) => view.key === key);

const MAX_REASON = 400;

/** The reason as one readable paragraph, cut at a word near 400 characters when `clamp`. */
export const clampReason = (text: string, clamp: boolean): { text: string; isLong: boolean } => {
  const clean = text.replace(/\s+/g, ' ').trim();
  const isLong = clean.length > MAX_REASON;
  if (!clamp || !isLong) {
    return { text: clean, isLong };
  }
  const cut = clean.slice(0, MAX_REASON);
  const space = cut.lastIndexOf(' ');
  return { text: `${cut.slice(0, space > MAX_REASON * 0.7 ? space : MAX_REASON)}…`, isLong };
};

const URL_IN_TEXT = /https?:\/\/[^\s)]+/;

/** The first link in the evidence, which is where the source says it. */
export const linkInEvidence = (evidence: string | undefined): string | undefined =>
  evidence?.match(URL_IN_TEXT)?.[0];
