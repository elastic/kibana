/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  OVERVIEW_FILTER_NAMES,
  type OverviewFilterName,
  type OverviewFilterOptions,
  type OverviewFilters,
} from '../../../../../common/overview_filters';
import { FacetButtons, FacetPills, type FacetConfig } from '../../../../components/facet_controls';
import { APPLICATION_OVERVIEW_EBT_ELEMENTS } from '../../../../ebt_constants';
import { FILTER_EBT_ELEMENTS, FILTER_LABELS, FILTER_NOTES } from './overview_filter_labels';
import { SavedViewsMenu } from './saved_views_menu';

export const OVERVIEW_FACETS: FacetConfig<OverviewFilterName> = {
  prefix: 'digitalExperienceOverview',
  buttonPrefix: 'digitalExperienceOverviewFilter',
  names: OVERVIEW_FILTER_NAMES,
  pinned: ['browser', 'country', 'device', 'appVersion', 'os'],
  labels: FILTER_LABELS,
  elements: FILTER_EBT_ELEMENTS,
  notes: FILTER_NOTES,
  actions: APPLICATION_OVERVIEW_EBT_ELEMENTS,
};

/** Keep selected values removable even when the latest response has no suggestions. */
export const visibleFilters = (
  options: OverviewFilterOptions | undefined,
  filters: OverviewFilters
): OverviewFilterName[] =>
  OVERVIEW_FACETS.pinned.filter(
    (name) => !options || options[name].length > 0 || (filters[name] ?? []).length > 0
  );

export function OverviewFilterButtons(
  props: Omit<React.ComponentProps<typeof FacetButtons<OverviewFilterName>>, 'config'>
) {
  return (
    <>
      <FacetButtons {...props} config={OVERVIEW_FACETS} />
      <SavedViewsMenu />
    </>
  );
}

export function OverviewFilterPills(
  props: Omit<React.ComponentProps<typeof FacetPills<OverviewFilterName>>, 'config'>
) {
  return <FacetPills {...props} config={OVERVIEW_FACETS} />;
}
