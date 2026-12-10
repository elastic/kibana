/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import React, { useMemo } from 'react';
import { useFetchInvestigationTeams } from '../../data/investigations/use_fetch_investigation_teams';
import { useOwnershipTeams } from '../../data/ownership/use_ownership_api';
import { FilterDropdown, type FilterDropdownOption } from '../../pages/ownership/filter_dropdown';
import { useFilterEmptyStates } from '../../pages/ownership/filter_empty_states';
import { teamState } from '../../pages/ownership/ownership_model';

const TEAM_LABEL = i18n.translate('xpack.nightshift.teamFilter.label', { defaultMessage: 'Team' });
const NO_TEAM = i18n.translate('xpack.nightshift.teamFilter.noTeam', {
  defaultMessage: 'No team',
});

/** The filter value for investigations without a team. */
export const NO_TEAM_VALUE = 'none';

interface TeamFilterProps {
  selected: string[];
  onChange: (selected: string[]) => void;
  testSubject: string;
}

/**
 * Filter by team on Home: every ownership team with its state mark and how many investigations it
 * has (0 when none), plus "No team" — the same options as the Investigations Team filter.
 */
export const TeamFilter = ({ selected, onChange, testSubject }: TeamFilterProps) => {
  const { counts, none, isLoading: countsLoading } = useFetchInvestigationTeams();
  const { data, isLoading: recordsLoading } = useOwnershipTeams();
  const empty = useFilterEmptyStates();

  const options = useMemo<FilterDropdownOption[]>(() => {
    const countOf = new Map(counts.map(({ team, count }) => [team, count]));
    const records = new Map<string, FilterDropdownOption>();
    for (const team of data?.teams ?? []) {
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
      values={selected}
      onChangeMany={onChange}
      onClear={() => onChange([])}
      testSubject={testSubject}
    />
  );
};
