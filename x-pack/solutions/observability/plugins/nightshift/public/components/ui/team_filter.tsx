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
import { OwnershipStateBadge } from '../../pages/ownership/state_badge';
import { GroupedFilter, type GroupedFilterOption } from './grouped_filter';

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
 * Filter by owning team, many at a time. The options are the shared grouped filter: Confirmed
 * teams, then Suggested ones, each with its badge and how many investigations it has, plus "No
 * team" for investigations nobody owns.
 */
export const TeamFilter = ({ selected, onChange, testSubject }: TeamFilterProps) => {
  const { counts, none, isLoading } = useFetchInvestigationTeams();
  const { data } = useTeams();

  const options = useMemo<GroupedFilterOption[]>(() => {
    const records = new Map((data?.teams ?? []).map((team) => [team.slug, team]));
    const countOf = new Map(counts.map(({ team, count }) => [team, count]));
    const isSuggested = (slug: string) => records.get(slug)?.status === 'suggested';
    // A team stays listed when it has investigations or is already selected, even if it has none
    // now. Suggested teams are always listed, so they can be picked and reviewed.
    const slugs = new Set([
      ...countOf.keys(),
      ...selected.filter((s) => s !== NO_TEAM_VALUE),
      ...[...records.keys()].filter(isSuggested),
    ]);
    return [
      ...[...slugs].map((slug): GroupedFilterOption => {
        const suggested = isSuggested(slug);
        return {
          value: slug,
          label: records.get(slug)?.name ?? slug,
          group: suggested ? 'suggested' : 'confirmed',
          count: countOf.get(slug) ?? 0,
          badge: <OwnershipStateBadge state={suggested ? 'suggested' : 'confirmed'} />,
        };
      }),
      { value: NO_TEAM_VALUE, label: NO_TEAM, group: 'confirmed', count: none, pinned: true },
    ];
  }, [counts, data?.teams, none, selected]);

  return (
    <GroupedFilter
      multiple
      label={TEAM_LABEL}
      anyLabel={TEAM_LABEL}
      options={options}
      values={selected}
      onChangeMany={onChange}
      isLoading={isLoading}
      testSubject={testSubject}
    />
  );
};
