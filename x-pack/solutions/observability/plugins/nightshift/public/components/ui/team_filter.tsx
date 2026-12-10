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
import { useCreateAction, useFilterEmptyStates } from '../../pages/ownership/filter_empty_states';
import { buildOwnershipTeamFilterOptions } from '../../pages/ownership/team_filter_options';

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
  /** Inside a parent's EuiFilterGroup: no group of its own. */
  bare?: boolean;
}

/**
 * Filter by team on Home: every team record with its state mark and how many investigations it
 * has (0 when none), plus "No team" — the same options as the Investigations Team filter.
 */
export const TeamFilter = ({ selected, onChange, testSubject, bare = false }: TeamFilterProps) => {
  const { counts, none, isLoading: countsLoading } = useFetchInvestigationTeams();
  const { data, isLoading: recordsLoading } = useOwnershipTeams();
  const empty = useFilterEmptyStates();
  const createTeam = useCreateAction('team');

  const options = useMemo<FilterDropdownOption[]>(
    () =>
      buildOwnershipTeamFilterOptions({
        teams: data?.teams ?? [],
        counts: new Map(counts.map(({ team, count }) => [team, count])),
        selected,
        noTeam: { label: NO_TEAM, count: none },
      }),
    [counts, data?.teams, none, selected]
  );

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
      values={selected}
      onChangeMany={onChange}
      onClear={() => onChange([])}
      testSubject={testSubject}
    />
  );
};
