/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import React, { useMemo, useState } from 'react';
import { NO_TEAM_VALUE } from '../../../components/ui/team_filter';
import { useOwnershipTeams } from '../../../data/ownership/use_ownership_api';
import { FilterDropdown, type FilterDropdownOption } from '../../ownership/filter_dropdown';
import { useFilterEmptyStates } from '../../ownership/filter_empty_states';
import { teamState } from '../../ownership/ownership_model';
import type { FilterOption } from '../utils/filter_automations';

const TEAM_LABEL = i18n.translate('xpack.nightshift.automations.teamFilter', {
  defaultMessage: 'Team',
});
const NO_TEAM = i18n.translate('xpack.nightshift.automations.noTeamFilter', {
  defaultMessage: 'No team',
});

/**
 * Team filter for Automations: one filter, many teams at a time, split under Confirmed and
 * Suggested like the Investigations Team filter, with how many automations each team has and
 * "No team" for the ones nobody has assigned. A team with no automations is still listed.
 */
export const AutomationTeamFilter = ({
  counts,
  noTeamCount,
  selected,
  onChange,
  testSubject,
}: {
  /** Automations per team slug. Leave out (with `noTeamCount`) to show no counts and no "No team". */
  counts?: FilterOption[];
  noTeamCount?: number;
  selected: string[];
  onChange: (selected: string[]) => void;
  testSubject: string;
}) => {
  // Names are fetched when the list first opens (or at once, to name a picked team).
  const [opened, setOpened] = useState(false);
  const { data, isLoading } = useOwnershipTeams({ enabled: opened || selected.length > 0 });
  const empty = useFilterEmptyStates();

  const options = useMemo<FilterDropdownOption[]>(() => {
    const countOf = new Map((counts ?? []).map(({ label, count }) => [label, count]));
    const records = new Map<string, FilterDropdownOption>();
    for (const team of data?.teams ?? []) {
      const state = teamState(team);
      if (state !== 'dismissed') {
        records.set(team.slug, {
          value: team.slug,
          label: team.name,
          group: state,
          count: counts ? (countOf.get(team.slug) ?? 0) : undefined,
        });
      }
    }
    const extra = [...countOf.keys(), ...selected].filter(
      (slug) => slug !== NO_TEAM_VALUE && !records.has(slug)
    );
    return [
      ...(noTeamCount === undefined
        ? []
        : [{ value: NO_TEAM_VALUE, label: NO_TEAM, count: noTeamCount, pinned: true }]),
      ...records.values(),
      ...[...new Set(extra)].map((slug) => ({
        value: slug,
        label: slug,
        group: 'other' as const,
        count: counts ? (countOf.get(slug) ?? 0) : undefined,
      })),
    ];
  }, [counts, data?.teams, noTeamCount, selected]);

  return (
    <FilterDropdown
      bare
      label={TEAM_LABEL}
      emptyState={empty.team}
      optionActions="team"
      options={options}
      isLoading={isLoading}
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
