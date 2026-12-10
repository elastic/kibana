/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import React, { useMemo, useState } from 'react';
import { useOwnershipTeams } from '../../../data/ownership/use_ownership_api';
import { FilterDropdown, type FilterDropdownOption } from '../../ownership/filter_dropdown';
import { useCreateAction, useFilterEmptyStates } from '../../ownership/filter_empty_states';
import { buildOwnershipTeamFilterOptions } from '../../ownership/team_filter_options';
import type { FilterOption } from '../utils/filter_automations';

const TEAM_LABEL = i18n.translate('xpack.nightshift.automations.teamFilter', {
  defaultMessage: 'Team',
});
const NO_TEAM = i18n.translate('xpack.nightshift.automations.noTeamFilter', {
  defaultMessage: 'No team',
});

/**
 * Team filter for Automations: one filter, many teams at a time, split by state like the
 * Investigations Team filter, with how many automations each team has and
 * "No team" for the ones nobody has assigned. A team with no automations is still listed.
 */
export const AutomationTeamFilter = ({
  counts,
  noTeamCount,
  selected,
  onChange,
  testSubject,
  ownershipOnly = false,
}: {
  /** Automations per team slug. Leave out (with `noTeamCount`) to show no counts and no "No team". */
  counts?: FilterOption[];
  noTeamCount?: number;
  selected: string[];
  onChange: (selected: string[]) => void;
  testSubject: string;
  /** List team records only. Off lists teams that only automations name too (Detections). */
  ownershipOnly?: boolean;
}) => {
  // Names are fetched when the list first opens (or at once, to name a picked team).
  const [opened, setOpened] = useState(false);
  const { data, isLoading } = useOwnershipTeams({ enabled: opened || selected.length > 0 });
  const empty = useFilterEmptyStates();
  const createTeam = useCreateAction('team');

  const options = useMemo<FilterDropdownOption[]>(() => {
    const countOf = new Map((counts ?? []).map(({ label, count }) => [label, count]));
    return buildOwnershipTeamFilterOptions({
      teams: data?.teams ?? [],
      counts: counts ? countOf : undefined,
      selected,
      noTeam: noTeamCount === undefined ? undefined : { label: NO_TEAM, count: noTeamCount },
      countOnly: ownershipOnly ? [] : [...countOf.keys()],
    });
  }, [counts, data?.teams, noTeamCount, ownershipOnly, selected]);

  return (
    <FilterDropdown
      bare
      label={TEAM_LABEL}
      emptyState={empty.team}
      createAction={createTeam}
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
