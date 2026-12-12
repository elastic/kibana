/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { omit } from 'lodash';
import { EuiText } from '@elastic/eui';
import type { FilterValue } from '../../common/filter_values';
import {
  encodeOverviewFilters,
  OVERVIEW_FILTERS_PARAM_MAX_LENGTH,
} from '../../common/overview_filters_param';
import {
  encodeTabFacets,
  TAB_FACETS_MAX_LENGTH,
  type ErrorFilterName,
  type FilterTab,
  type NetworkFilterName,
} from '../../common/tab_facets';
import { useEnvironment } from '../hooks/use_environment';
import { useFilterDraft, useFilterFlyout } from '../hooks/use_filter_flyout';
import { useFittingCount } from '../hooks/use_fitting_count';
import { useFormatters } from '../hooks/use_formatters';
import { useOverviewFilters } from '../hooks/use_overview_filters';
import { useUpdateUrlQuery } from '../hooks/use_update_url_query';
import { SavedViewsMenu } from '../pages/application_details/otel_overview/components/saved_views_menu';
import { ApplicationTabToolbar } from './application_tab_toolbar';
import {
  FacetButtons,
  FacetPills,
  FILTERS_TOO_LONG,
  limitFilters,
  type FacetProps,
  type FacetValues,
} from './facet_controls';
import { FacetFlyout } from './facet_flyout';

type TabFilterName = ErrorFilterName | NetworkFilterName;

export function TabFilterToolbar<Name extends TabFilterName>({
  tab,
  environments,
  onRefresh,
  leading,
  ...facets
}: FacetProps<Name> & {
  tab: FilterTab;
  environments?: string[];
  onRefresh: () => void;
  leading?: React.ReactNode;
}) {
  const { filters, config, options, isLoading } = facets;
  const { environment } = useEnvironment();
  const { filters: overview } = useOverviewFilters();
  const update = useUpdateUrlQuery();
  const formatters = useFormatters();
  const flyout = useFilterFlyout();
  const [tooLong, setTooLong] = useState(false);
  const visible = config.pinned.filter(
    (name) => !options || options[name].length || filters[name]?.length
  );
  const { containerRef, count, isWrapped } = useFittingCount({
    total: flyout.showQuickFilters ? visible.length : 0,
    wrapBelow: 2,
    resetKey: JSON.stringify([environment, visible, filters]),
  });

  // Leave unsupported filters in the URL for the return to Overview, even on Clear.
  const patchOf = (next: FacetValues<TabFilterName>) => {
    const shared = encodeOverviewFilters({ ...omit(overview, config.names), ...next });
    const extra = encodeTabFacets(tab, next);
    if (
      (shared?.length ?? 0) > OVERVIEW_FILTERS_PARAM_MAX_LENGTH ||
      (extra?.length ?? 0) > TAB_FACETS_MAX_LENGTH
    ) {
      return undefined;
    }
    return { filters: shared, [tab === 'errors' ? 'errorFacets' : 'networkFacets']: extra };
  };
  const apply = (next: FacetValues<Name>) => {
    const patch = patchOf(next);
    setTooLong(!patch);
    if (patch) update(patch);
  };
  const setFilter = (name: Name, values: FilterValue[]) => apply({ ...filters, [name]: values });
  const views = <SavedViewsMenu tab={tab} />;

  return (
    <>
      <ApplicationTabToolbar
        containerRef={containerRef}
        isFiltersOnOwnRow={isWrapped}
        showFilters={flyout.showQuickFilters}
        environments={environments}
        isLoading={Boolean(isLoading)}
        onRefresh={onRefresh}
        leading={leading}
        filters={
          <>
            <FacetButtons
              {...facets}
              names={limitFilters(visible, filters, count)}
              formatters={formatters}
              setFilter={setFilter}
              onOpenAllFilters={() => {
                setTooLong(false);
                flyout.open();
              }}
            />
            {views}
          </>
        }
      >
        {Object.keys(filters).length > 0 && (
          <FacetPills {...facets} setFilter={setFilter} onClear={() => apply({})} />
        )}
      </ApplicationTabToolbar>
      {tooLong && (
        <EuiText size="s" color="danger" role="alert">
          {FILTERS_TOO_LONG}
        </EuiText>
      )}
      {flyout.isOpen && (
        <TabFilterDraft
          {...facets}
          tab={tab}
          flyout={flyout}
          environments={environments}
          views={views}
          formatters={formatters}
          onApply={apply}
          isValid={(next) => Boolean(patchOf(next))}
        />
      )}
    </>
  );
}

function TabFilterDraft<Name extends TabFilterName>({
  isValid,
  ...props
}: Omit<React.ComponentProps<typeof FacetFlyout<Name>>, 'draft' | 'setDraft'> & {
  isValid: (filters: FacetValues<Name>) => boolean;
}) {
  const [draft, setDraft] = useFilterDraft(props.filters);
  return (
    <FacetFlyout
      {...props}
      draft={draft}
      setDraft={setDraft}
      validationError={isValid(draft) ? undefined : FILTERS_TOO_LONG}
    />
  );
}
