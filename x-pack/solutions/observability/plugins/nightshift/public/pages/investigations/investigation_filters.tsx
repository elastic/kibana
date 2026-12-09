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

const TEAM_LABEL = i18n.translate('xpack.nightshift.investigationFilters.responsibleTeam', {
  defaultMessage: 'Responsible team',
});
const AFFECTED_LABEL = i18n.translate('xpack.nightshift.investigationFilters.affectedTeam', {
  defaultMessage: 'Affected team',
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
 * Team filter for Investigations: many at a time, split under Confirmed and Suggested like the
 * Services page. A team no ownership record knows about is listed under Other.
 */
export const InvestigationTeamFilter = ({ selected, onChange, testSubject }: Props) => {
  // Options are fetched when the list first opens (or at once, to name a picked team).
  const [opened, setOpened] = useState(false);
  const enabled = opened || selected.length > 0;
  const { counts, none } = useFetchInvestigationTeams({ enabled });
  const { data } = useOwnershipTeams({ enabled });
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
      options={options}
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

/**
 * Affected team filter: the teams told about an investigation for their information (owners of
 * impacted services), under Active and Suggested. Counted from the investigations listed.
 */
export const InvestigationAffectedTeamFilter = ({
  selected,
  onChange,
  testSubject,
  investigations,
}: Props & { investigations: ReadonlyArray<{ metadata: { affected_teams?: string[] } }> }) => {
  const [opened, setOpened] = useState(false);
  const enabled = opened || selected.length > 0;
  const { data } = useOwnershipTeams({ enabled });
  const empty = useFilterEmptyStates();

  const options = useMemo<FilterDropdownOption[]>(() => {
    const countOf = new Map<string, number>();
    for (const { metadata } of investigations) {
      for (const slug of new Set(metadata.affected_teams ?? [])) {
        countOf.set(slug, (countOf.get(slug) ?? 0) + 1);
      }
    }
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
    const extra = [...new Set([...countOf.keys(), ...selected])].filter(
      (slug) => !records.has(slug)
    );
    return [
      ...records.values(),
      ...extra.map((slug) => ({
        value: slug,
        label: slug,
        group: 'other' as const,
        count: countOf.get(slug) ?? 0,
      })),
    ];
  }, [data?.teams, investigations, selected]);

  return (
    <FilterDropdown
      label={AFFECTED_LABEL}
      emptyState={empty.team}
      options={options}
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

/** Affected filter: any of the teams. */
export const matchesTeamRoleFilters = (
  metadata: InvestigationMetadata,
  { affected }: { affected?: string[] }
): boolean =>
  !affected?.length || (metadata.affected_teams ?? []).some((slug) => affected.includes(slug));

/**
 * Service filter for Investigations: Confirmed, Known (seen in the data) and Suggested from
 * the ownership records; a service only investigations mention goes under Other.
 */
export const InvestigationServiceFilter = ({ selected, onChange, testSubject }: Props) => {
  const [opened, setOpened] = useState(false);
  const enabled = opened || selected.length > 0;
  const { services } = useFetchInvestigationServices({ enabled });
  const { data } = useOwnershipServices({ enabled });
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
      ...[...records.values()].filter(
        ({ value, count }) => (count ?? 0) > 0 || selected.includes(value)
      ),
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
      options={options}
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
