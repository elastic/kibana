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
import { FilterDropdown } from '../../pages/ownership/filter_dropdown';
import { useCreateAction, useFilterEmptyStates } from '../../pages/ownership/filter_empty_states';
import { buildOwnershipServiceFilterOptions } from '../../pages/ownership/service_filter_options';

const SERVICE_LABEL = i18n.translate('xpack.nightshift.serviceFilter.label', {
  defaultMessage: 'Service',
});

interface ServiceFilterProps {
  selected: string[];
  onChange: (selected: string[]) => void;
  testSubject: string;
  bare?: boolean;
}

/**
 * Shared ownership Service filter (same list as Home / Investigations / Wiki). Prefer
 * InvestigationServiceFilter on those pages; this stays for callers that want the same options.
 */
export const ServiceFilter = ({
  selected,
  onChange,
  testSubject,
  bare = false,
}: ServiceFilterProps) => {
  const { services, isLoading: countsLoading } = useFetchInvestigationServices();
  const { data, isLoading: recordsLoading } = useOwnershipServices();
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
      values={selected}
      onChangeMany={onChange}
      onClear={() => onChange([])}
      testSubject={testSubject}
    />
  );
};
