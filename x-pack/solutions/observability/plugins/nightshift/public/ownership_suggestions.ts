/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { OwnershipSuggestion } from '@kbn/agentic-investigations-plugin/public';
import type { OwnershipTeam, ServiceRecord } from '@kbn/nightshift-investigations-plugin/common';
import { i18n } from '@kbn/i18n';
import { FIELD_LABELS } from './pages/ownership/to_confirm';
import {
  serviceReviewItems,
  teamReviewItems,
  type ReviewItem,
} from './pages/ownership/ownership_model';

/** How a decision reaches the accept and dismiss routes: `POST /internal/ownership/...`. */
export type DecideOwnership = (
  entity: 'teams' | 'services',
  id: string,
  decision: 'accept' | 'dismiss',
  suggestionId: string
) => Promise<void>;

const suggestionFor = (
  item: ReviewItem,
  decide: DecideOwnership
): OwnershipSuggestion | undefined => {
  if (item.kind === 'field') {
    const entity = item.entity === 'team' ? 'teams' : 'services';
    return {
      key: item.key,
      subject: item.id,
      subjectKind: item.entity === 'team' ? 'team' : 'service',
      field: FIELD_LABELS[item.field] ?? item.field,
      current: item.current,
      suggested: item.suggestion.value,
      source: item.suggestion.source,
      evidence: item.suggestion.evidence,
      accept: () => decide(entity, item.id, 'accept', item.suggestion.id),
      keepCurrent: () => decide(entity, item.id, 'dismiss', item.suggestion.id),
    };
  }
  if (item.kind === 'owner_move') {
    return {
      key: item.key,
      subject: item.service,
      subjectKind: 'service',
      field:
        FIELD_LABELS.owner ??
        i18n.translate('xpack.nightshift.ownershipSuggestions.owner', {
          defaultMessage: 'Owner',
        }),
      current: item.from || undefined,
      suggested: item.to,
      source: item.suggestion.source,
      evidence: item.suggestion.evidence,
      accept: () => decide('services', item.service, 'accept', item.suggestion.id),
      keepCurrent: () => decide('services', item.service, 'dismiss', item.suggestion.id),
    };
  }
  return undefined;
};

/**
 * The field and owner-move suggestions waiting on an investigation's teams and services, each with
 * the accept and dismiss calls ("Keep current"). Whole new teams and services are left to the
 * Teams and Services pages.
 */
export const pendingOwnershipSuggestions = ({
  teams,
  services,
  scope,
  decide,
}: {
  teams: readonly OwnershipTeam[];
  services: readonly ServiceRecord[];
  scope: { teams: string[]; services: string[] };
  decide: DecideOwnership;
}): OwnershipSuggestion[] => {
  const wantedServices = new Set(scope.services.map((name) => name.trim().toLowerCase()));
  const items = [
    ...teams
      .filter(({ slug }) => scope.teams.includes(slug))
      .flatMap((t) => teamReviewItems(t, teams)),
    ...services
      .filter(({ name }) => wantedServices.has(name.trim().toLowerCase()))
      .flatMap(serviceReviewItems),
  ];
  const seen = new Set<string>();
  return items.flatMap((item) => {
    const suggestion = seen.has(item.key) ? undefined : suggestionFor(item, decide);
    seen.add(item.key);
    return suggestion ? [suggestion] : [];
  });
};
