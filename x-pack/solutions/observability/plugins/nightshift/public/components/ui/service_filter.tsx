/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import React, { useMemo } from 'react';
import { useFetchInvestigationServices } from '../../data/investigations/use_fetch_investigation_services';
import { PlainFilter, type PlainFilterOption } from './plain_filter';

const SERVICE_LABEL = i18n.translate('xpack.nightshift.serviceFilter.label', {
  defaultMessage: 'Service',
});

interface ServiceFilterProps {
  selected: string[];
  onChange: (selected: string[]) => void;
  testSubject: string;
}

/** Filter by impacted service, many at a time, each with how many investigations it has. */
export const ServiceFilter = ({ selected, onChange, testSubject }: ServiceFilterProps) => {
  const { services, isLoading } = useFetchInvestigationServices();

  const options = useMemo<PlainFilterOption[]>(() => {
    const countOf = new Map(services.map(({ service, count }) => [service, count]));
    // A selected service stays listed even when no investigation has it now.
    return [...new Set([...countOf.keys(), ...selected])].map((name) => ({
      value: name,
      label: name,
      count: countOf.get(name) ?? 0,
    }));
  }, [services, selected]);

  return (
    <PlainFilter
      label={SERVICE_LABEL}
      options={options}
      values={selected}
      onChange={onChange}
      isLoading={isLoading}
      testSubject={testSubject}
    />
  );
};
