/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import React, { useMemo } from 'react';
import { useFetchInvestigationServices } from '../../data/investigations/use_fetch_investigation_services';
import { useOwnershipServices } from '../../data/ownership/use_ownership_api';
import { serviceState, type KnownState } from '../../pages/ownership/ownership_model';
import { OwnershipStateBadge } from '../../pages/ownership/state_badge';
import { GroupedFilter, type GroupedFilterOption } from './grouped_filter';

const SERVICE_LABEL = i18n.translate('xpack.nightshift.serviceFilter.label', {
  defaultMessage: 'Service',
});

interface ServiceFilterProps {
  selected: string[];
  onChange: (selected: string[]) => void;
  testSubject: string;
}

/**
 * Filter by impacted service, many at a time, each with how many investigations it has. The
 * options are the shared grouped filter: Confirmed holds confirmed and seen-in-data services,
 * Suggested the rest. A service with no record at all counts as Suggested.
 */
export const ServiceFilter = ({ selected, onChange, testSubject }: ServiceFilterProps) => {
  const { services, isLoading } = useFetchInvestigationServices();
  const { data: records } = useOwnershipServices();

  const options = useMemo<GroupedFilterOption[]>(() => {
    const countOf = new Map(services.map(({ service, count }) => [service, count]));
    const stateOf = new Map<string, KnownState | 'dismissed'>(
      (records?.services ?? []).map((record) => [
        record.name.trim().toLowerCase(),
        serviceState(record),
      ])
    );
    // Known services are always listed, so they can be picked before any investigation has them.
    // A suggested one is listed when an investigation has it or it is selected. A selected service
    // stays listed even when no investigation in the list has it now.
    const names = new Set([
      ...countOf.keys(),
      ...selected,
      ...[...stateOf]
        .filter(([, state]) => state === 'confirmed' || state === 'seen_in_data')
        .map(([name]) => name),
    ]);
    return [...names].map((name): GroupedFilterOption => {
      const recorded = stateOf.get(name);
      const state: KnownState = recorded && recorded !== 'dismissed' ? recorded : 'suggested';
      return {
        value: name,
        label: name,
        group: state === 'suggested' ? 'suggested' : 'confirmed',
        count: countOf.get(name) ?? 0,
        badge: <OwnershipStateBadge state={state} />,
      };
    });
  }, [services, records?.services, selected]);

  return (
    <GroupedFilter
      multiple
      label={SERVICE_LABEL}
      anyLabel={SERVICE_LABEL}
      options={options}
      values={selected}
      onChangeMany={onChange}
      isLoading={isLoading}
      testSubject={testSubject}
    />
  );
};
