/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import React, { useMemo } from 'react';
import { useFetchInvestigationTeams } from '../../data/investigations/use_fetch_investigation_teams';
import { useTeams } from '../../data/ownership/use_ownership';
import { FilterDropdown, type FilterDropdownOption } from '../../pages/ownership/filter_dropdown';
import { useFilterEmptyStates } from '../../pages/ownership/filter_empty_states';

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
 * Filter by owning team, many at a time: Active and Suggested teams (each with its state mark)
 * with how many investigations each has, plus "No team" for investigations nobody owns.
 */
export const TeamFilter = ({ selected, onChange, testSubject }: TeamFilterProps) => {
  const { counts, none, isLoading: countsLoading } = useFetchInvestigationTeams();
  const { data, isLoading: recordsLoading } = useTeams();
  const empty = useFilterEmptyStates();

  const options = useMemo<FilterDropdownOption[]>(() => {
    const records = new Map(
      (data?.teams ?? []).map((team) => [
        team.slug,
        {
          name: team.name,
          group: team.status === 'confirmed' ? 'confirmed' : 'suggested',
        } as const,
      ])
    );
    const countOf = new Map(counts.map(({ team, count }) => [team, count]));
    // A team stays listed when it has investigations or is already selected.
    const slugs = new Set([...countOf.keys(), ...selected.filter((s) => s !== NO_TEAM_VALUE)]);
    return [
      { value: NO_TEAM_VALUE, label: NO_TEAM, count: none, pinned: true },
      ...[...slugs].map((slug) => ({
        value: slug,
        label: records.get(slug)?.name ?? slug,
        group: records.get(slug)?.group ?? ('other' as const),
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
