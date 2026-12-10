/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { InvestigationMetadata } from '@kbn/agentic-investigations-plugin/common';
import React, { useMemo, useState } from 'react';
import { useFetchInvestigationServices } from '../../data/investigations/use_fetch_investigation_services';
import { useFetchInvestigationTeams } from '../../data/investigations/use_fetch_investigation_teams';
import { useOwnershipServices, useOwnershipTeams } from '../../data/ownership/use_ownership_api';
import { NO_TEAM_VALUE } from '../../components/ui/team_filter';
import { FilterDropdown, type FilterDropdownOption } from '../ownership/filter_dropdown';
import { useFilterEmptyStates } from '../ownership/filter_empty_states';
import { serviceState, teamState } from '../ownership/ownership_model';

const TEAM_LABEL = i18n.translate('xpack.nightshift.investigationFilters.team', {
  defaultMessage: 'Team',
});
const SERVICE_LABEL = i18n.translate('xpack.nightshift.investigationFilters.service', {
  defaultMessage: 'Service',
});
const NO_TEAM = i18n.translate('xpack.nightshift.investigationFilters.noTeam', {
  defaultMessage: 'No team',
});

interface Props {
  selected: string[];
  onChange: (selected: string[]) => void;
  testSubject: string;
}

/**
 * Team filter for Investigations: teams responsible for or impacted by an investigation, many at
 * a time, each with its ownership state mark. A team no ownership record knows about has no mark.
 */
export const InvestigationTeamFilter = ({ selected, onChange, testSubject }: Props) => {
  // Options are fetched when the list first opens (or at once, to name a picked team).
  const [opened, setOpened] = useState(false);
  const enabled = opened || selected.length > 0;
  const { counts, none, isLoading: countsLoading } = useFetchInvestigationTeams({ enabled });
  const { data, isLoading: recordsLoading } = useOwnershipTeams({ enabled });
  const empty = useFilterEmptyStates();

  const options = useMemo<FilterDropdownOption[]>(() => {
    // The route counts teams as investigations spell them; fold name spellings into the slug.
    const known = data?.teams ?? [];
    const countOf = new Map<string, number>();
    for (const { team, count } of counts) {
      const slug = resolveTeam(team, known);
      countOf.set(slug, (countOf.get(slug) ?? 0) + count);
    }
    const records = new Map<string, FilterDropdownOption>();
    for (const team of known) {
      const state = teamState(team);
      if (state !== 'dismissed') {
        records.set(team.slug, {
          value: team.slug,
          label: team.name,
          group: state,
          count: countOf.get(team.slug) ?? 0,
        });
      }
    }
    // Teams investigations mention, and picked ones, stay listed even with no record.
    const extra = [...countOf.keys(), ...selected].filter(
      (slug) => slug !== NO_TEAM_VALUE && !records.has(slug)
    );
    return [
      { value: NO_TEAM_VALUE, label: NO_TEAM, count: none, pinned: true },
      ...[...records.values()],
      ...[...new Set(extra)].map((slug) => ({
        value: slug,
        label: slug,
        group: 'other' as const,
        count: countOf.get(slug) ?? 0,
      })),
    ];
  }, [counts, data?.teams, none, selected]);

  return (
    <FilterDropdown
      label={TEAM_LABEL}
      emptyState={empty.team}
      optionActions="team"
      options={options}
      isLoading={countsLoading || recordsLoading}
      multiple
      grouped
      onOpenChange={(isOpen) => isOpen && setOpened(true)}
      values={selected}
      onChangeMany={onChange}
      onClear={() => onChange([])}
      testSubject={testSubject}
    />
  );
};

/** Comparable form of a team slug or name, so `Control Plane Serverless` finds `control-plane-serverless`. */
const teamKey = (value: string): string =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

interface TeamRecord {
  slug: string;
  name: string;
}

/**
 * The ownership record's slug for a team as an investigation spells it (slug or name, any case
 * or punctuation); a team no record knows stays under its normalised spelling.
 */
const resolveTeam = (value: string, records: readonly TeamRecord[]): string => {
  const exact = records.find(({ slug }) => slug === value);
  if (exact) {
    return exact.slug;
  }
  const key = teamKey(value);
  return (
    records.find(({ slug, name }) => teamKey(slug) === key || teamKey(name) === key)?.slug ?? key
  );
};

/**
 * An investigation is for a team when the team is responsible for it or impacted by it (the
 * role does not matter), including unconfirmed suggested owners. `none` matches investigations
 * with neither confirmed nor suggested involvement. No team picked matches all. Teams match by
 * slug or normalised name, through the ownership records when given.
 */
export const matchesTeamFilter = (
  metadata: InvestigationMetadata,
  teams?: string[],
  records: readonly TeamRecord[] = []
): boolean => {
  if (!teams?.length) {
    return true;
  }
  const removed = new Set(metadata.removed_teams ?? []);
  const involved = [
    ...new Set(
      [
        metadata.team,
        ...(metadata.teams ?? []),
        ...(metadata.affected_teams ?? []),
        ...(metadata.suggested_owners ?? []),
        ...(metadata.team_suggestions ?? []),
      ]
        .filter((slug): slug is string => Boolean(slug) && !removed.has(slug as string))
        .map((slug) => resolveTeam(slug, records))
    ),
  ];
  if (involved.length === 0) {
    return teams.includes(NO_TEAM_VALUE);
  }
  const wanted = new Set(
    teams.filter((slug) => slug !== NO_TEAM_VALUE).map((slug) => resolveTeam(slug, records))
  );
  return involved.some((slug) => wanted.has(slug));
};

/**
 * Service filter for Investigations: ownership records with a state mark; a service only
 * investigations mention has no mark.
 */
export const InvestigationServiceFilter = ({ selected, onChange, testSubject }: Props) => {
  const [opened, setOpened] = useState(false);
  const enabled = opened || selected.length > 0;
  const { services, isLoading: countsLoading } = useFetchInvestigationServices({ enabled });
  const { data, isLoading: recordsLoading } = useOwnershipServices({ enabled });
  const empty = useFilterEmptyStates();

  const options = useMemo<FilterDropdownOption[]>(() => {
    const countOf = new Map(services.map(({ service, count }) => [service, count]));
    const records = new Map<string, FilterDropdownOption>();
    for (const service of data?.services ?? []) {
      const state = serviceState(service);
      if (state !== 'dismissed') {
        records.set(service.name, {
          value: service.name,
          label: service.name,
          group: state,
          count: countOf.get(service.name) ?? 0,
        });
      }
    }
    const extra = [...new Set([...countOf.keys(), ...selected])].filter(
      (name) => !records.has(name)
    );
    return [
      // Every service the ownership records know, with its investigation count (0 when none).
      ...records.values(),
      ...extra.map((name) => ({
        value: name,
        label: name,
        group: 'other' as const,
        count: countOf.get(name) ?? 0,
      })),
    ];
  }, [services, data?.services, selected]);

  return (
    <FilterDropdown
      label={SERVICE_LABEL}
      emptyState={empty.service}
      optionActions="service"
      options={options}
      isLoading={countsLoading || recordsLoading}
      multiple
      grouped
      onOpenChange={(isOpen) => isOpen && setOpened(true)}
      values={selected}
      onChangeMany={onChange}
      onClear={() => onChange([])}
      testSubject={testSubject}
    />
  );
};
