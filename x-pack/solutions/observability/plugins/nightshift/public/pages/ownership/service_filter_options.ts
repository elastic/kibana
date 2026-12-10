/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ServiceRecord } from '@kbn/nightshift-investigations-plugin/common';
import type { FilterDropdownOption } from './filter_dropdown';
import { serviceState } from './ownership_model';

/**
 * The one Service filter list Nightshift shares (Home, Investigations, Wiki, …): every
 * non-dismissed ownership service, optionally with a count. Telemetry and investigations that
 * mention a name must record it as a discovered service first — filters do not invent extras.
 */
export const buildOwnershipServiceFilterOptions = (
  services: readonly ServiceRecord[],
  counts?: ReadonlyMap<string, number>
): FilterDropdownOption[] => {
  const options: FilterDropdownOption[] = [];
  for (const service of services) {
    const state = serviceState(service);
    if (state === 'dismissed' || service.no_record) {
      continue;
    }
    options.push({
      value: service.name,
      label: service.name,
      group: state,
      ...(counts ? { count: counts.get(service.name) ?? 0 } : {}),
    });
  }
  return options;
};
