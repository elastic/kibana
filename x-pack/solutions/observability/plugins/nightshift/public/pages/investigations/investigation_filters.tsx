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
import {
  getServicesForRole,
  type InvestigationServiceRole,
} from '../../components/ui/investigation_services';
import {
  getInvestigationTeamBadges,
  type InvestigationTeamRole,
} from '../../components/ui/investigation_teams';
import { NO_TEAM_VALUE } from '../../components/ui/team_filter';
import { FilterDropdown, type FilterDropdownOption } from '../ownership/filter_dropdown';
import { useCreateAction, useFilterEmptyStates } from '../ownership/filter_empty_states';
import { buildOwnershipTeamFilterOptions } from '../ownership/team_filter_options';
import { buildOwnershipServiceFilterOptions } from '../ownership/service_filter_options';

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
  /** Inside a parent's EuiFilterGroup: no group of its own. */
  bare?: boolean;
}

/**
 * Team filter for Investigations: teams responsible for or impacted by an investigation, many at
 * a time, each with its ownership state mark. A team no ownership record knows about has no mark.
 */
export const InvestigationTeamFilter = ({
  selected,
  onChange,
  testSubject,
  bare = false,
}: Props) => {
  // Options are fetched when the list first opens (or at once, to name a picked team).
  const [opened, setOpened] = useState(false);
  const enabled = opened || selected.length > 0;
  const { counts, none, isLoading: countsLoading } = useFetchInvestigationTeams({ enabled });
  const { data, isLoading: recordsLoading } = useOwnershipTeams({ enabled });
  const empty = useFilterEmptyStates();
  const createTeam = useCreateAction('team');

  const options = useMemo<FilterDropdownOption[]>(() => {
    // The route counts teams as investigations spell them; fold name spellings into the slug.
    const known = data?.teams ?? [];
    const countOf = new Map<string, number>();
    for (const { team, count } of counts) {
      const slug = resolveTeam(team, known);
      countOf.set(slug, (countOf.get(slug) ?? 0) + count);
    }
    return buildOwnershipTeamFilterOptions({
      teams: known,
      counts: countOf,
      selected,
      noTeam: { label: NO_TEAM, count: none },
    });
  }, [counts, data?.teams, none, selected]);

  return (
    <FilterDropdown
      bare={bare}
      label={TEAM_LABEL}
      emptyState={empty.team}
      createAction={createTeam}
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
  const involved = [
    ...new Set(getInvestigationTeamBadges(metadata).map(({ slug }) => resolveTeam(slug, records))),
  ];
  if (involved.length === 0) {
    return teams.includes(NO_TEAM_VALUE);
  }
  const wanted = new Set(
    teams.filter((slug) => slug !== NO_TEAM_VALUE).map((slug) => resolveTeam(slug, records))
  );
  return involved.some((slug) => wanted.has(slug));
};

/** The investigation has one of these teams in the Responsible or Impacted column. */
export const matchesTeamColumn = (
  metadata: InvestigationMetadata,
  role: InvestigationTeamRole,
  teams?: readonly string[],
  records: readonly TeamRecord[] = []
): boolean => {
  if (!teams?.length) {
    return true;
  }
  const wanted = new Set(teams.map((slug) => resolveTeam(slug, records)));
  return getInvestigationTeamBadges(metadata, role).some(({ slug }) =>
    wanted.has(resolveTeam(slug, records))
  );
};

/** The investigation has one of these services in the Causal or Impacted column. */
export const matchesServiceColumn = (
  metadata: InvestigationMetadata,
  role: InvestigationServiceRole,
  services?: readonly string[]
): boolean => {
  if (!services?.length) {
    return true;
  }
  const wanted = new Set(services.map((name) => name.toLowerCase()));
  return getServicesForRole(metadata, role).some((name) => wanted.has(name));
};

/**
 * Service filter for Home and Investigations: the shared ownership service list, with how many
 * investigations each has (0 when none). Names only investigations mention are not listed until
 * they are recorded as a discovered service.
 */
export const InvestigationServiceFilter = ({
  selected,
  onChange,
  testSubject,
  bare = false,
}: Props) => {
  const [opened, setOpened] = useState(false);
  const enabled = opened || selected.length > 0;
  const { services, isLoading: countsLoading } = useFetchInvestigationServices({ enabled });
  const { data, isLoading: recordsLoading } = useOwnershipServices({ enabled });
  const empty = useFilterEmptyStates();
  const createService = useCreateAction('service');

  const options = useMemo(
    () =>
      buildOwnershipServiceFilterOptions(
        data?.services ?? [],
        new Map(services.map(({ service, count }) => [service, count]))
      ),
    [services, data?.services]
  );

  return (
    <FilterDropdown
      bare={bare}
      label={SERVICE_LABEL}
      emptyState={empty.service}
      createAction={createService}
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
