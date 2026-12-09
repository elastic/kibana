/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  SEEN_IN_ELASTICSEARCH,
  normalizeEvidenceSource,
  type OwnershipTeam,
  type SameAsSuggestion,
  type ServiceRecord,
} from '@kbn/nightshift-investigations-plugin/common';
import { serviceSources, teamSources } from './ownership_model';

/**
 * "Same as?": two records that may be one thing, found by different sources ("checkout-api" from
 * GitHub and "Checkout API" from PagerDuty). Stored on the stronger record; one row per pair.
 * Pure, so the lists and the flyouts show the same rows.
 */

export interface SameAsSide {
  id: string;
  name: string;
  /** Where it was found, as system ids (`github`, `pagerduty`, `elasticsearch`...). */
  sources: string[];
}

export interface SameAsRow {
  key: string;
  kind: 'teams' | 'services';
  /** The record the suggestion is on: the one kept when the two are merged (unless the other is accepted). */
  holder: SameAsSide;
  other: SameAsSide & { kind: SameAsSuggestion['kind'] };
  reason: string;
  score: number;
}

const systems = (raw: readonly string[]) => [
  ...new Set(raw.flatMap((source) => normalizeEvidenceSource(source) ?? [])),
];

const rowsOf = (
  kind: SameAsRow['kind'],
  holder: SameAsSide,
  suggestions: readonly SameAsSuggestion[] | undefined,
  named: (id: string) => string | undefined
): SameAsRow[] =>
  (suggestions ?? []).map((suggestion) => ({
    key: `${kind}:${holder.id}:${suggestion.id}`,
    kind,
    holder,
    other: {
      id: suggestion.id,
      name: named(suggestion.id) ?? suggestion.name,
      sources: suggestion.sources,
      kind: suggestion.kind,
    },
    reason: suggestion.reason,
    score: suggestion.score,
  }));

export const teamSameAsRows = (teams: readonly OwnershipTeam[]): SameAsRow[] => {
  const nameOf = (slug: string) => teams.find((team) => team.slug === slug)?.name;
  return teams.flatMap((team) =>
    rowsOf(
      'teams',
      { id: team.slug, name: team.name, sources: systems(teamSources(team)) },
      team.same_as_suggestions,
      nameOf
    )
  );
};

export const serviceSameAsRows = (services: readonly ServiceRecord[]): SameAsRow[] =>
  services.flatMap((service) =>
    rowsOf(
      'services',
      {
        id: service.name,
        name: service.name,
        sources: [
          ...(service.seen_in_data ? [SEEN_IN_ELASTICSEARCH] : []),
          ...systems(serviceSources(service)),
        ],
      },
      service.same_as_suggestions,
      () => undefined
    )
  );

/** The rows about one record, whichever side it is on. */
export const sameAsRowsFor = (rows: readonly SameAsRow[], id: string): SameAsRow[] =>
  rows.filter(
    (row) => row.holder.id === id || (row.other.kind !== 'telemetry' && row.other.id === id)
  );
