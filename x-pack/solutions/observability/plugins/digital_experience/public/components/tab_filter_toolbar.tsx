/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { omit } from 'lodash';
import { EuiText } from '@elastic/eui';
import { OVERVIEW_FILTER_LABELS } from '../../common/describe_overview_filters';
import { PAGE_FILTER_NAMES } from '../../common/overview_filters';
import type { FilterValue } from '../../common/filter_values';
import type { ViewTab } from '../../common/saved_views';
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
import type { UnsavedViewTab } from '../hooks/use_filter_scroll';
import { useFittingCount } from '../hooks/use_fitting_count';
import { useFormatters } from '../hooks/use_formatters';
import { useOverviewFilters } from '../hooks/use_overview_filters';
import { useUpdateUrlQuery } from '../hooks/use_update_url_query';
import { unappliedPageFiltersNote } from '../utils/page_filter_notes';
import { ScopeNote } from './data_panel';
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

interface ToolbarProps {
  environments?: string[];
  onRefresh: () => void;
  leading?: React.ReactNode;
}

export function TabFilterToolbar<Name extends TabFilterName>(
  props: ToolbarProps & FacetProps<Name> & { tab: FilterTab }
) {
  const { tab, config, filters } = props;
  const { filters: overview } = useOverviewFilters();
  const update = useUpdateUrlQuery();
  const [tooLong, setTooLong] = useState(false);
  // The page filters of the Overview that this tab can't take: they stay in the URL, but narrow nothing here
  const unappliedPageFilters = PAGE_FILTER_NAMES.filter(
    (name) =>
      !config.names.some((supported) => supported === name) && (overview[name] ?? []).length > 0
  ).map((name) => OVERVIEW_FILTER_LABELS[name]);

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
  return (
    <>
      <FacetToolbar<Name>
        {...props}
        setFilter={(name, values) => apply({ ...filters, [name]: values })}
        onClear={() => apply({})}
        onApply={apply}
        isValid={(next) => Boolean(patchOf(next))}
        onOpen={() => setTooLong(false)}
      />
      {unappliedPageFilters.length > 0 && (
        <ScopeNote data-test-subj="digitalExperienceTabUnappliedPageFilters">
          {unappliedPageFiltersNote(unappliedPageFilters)}
        </ScopeNote>
      )}
      {tooLong && (
        <EuiText size="s" color="danger" role="alert">
          {FILTERS_TOO_LONG}
        </EuiText>
      )}
    </>
  );
}

export function FacetToolbar<Name extends string>({
  tab,
  environments,
  onRefresh,
  leading,
  setFilter,
  onClear,
  onApply,
  isValid,
  onOpen,
  children,
  ...facets
}: ToolbarProps &
  FacetProps<Name> & {
    tab: ViewTab | UnsavedViewTab;
    setFilter: (name: Name, values: FilterValue[]) => void;
    onClear: () => void;
    onApply: (filters: FacetValues<Name>) => void;
    isValid: (filters: FacetValues<Name>) => boolean;
    onOpen?: () => void;
    children?: React.ReactNode;
  }) {
  const { filters, config, options, isLoading } = facets;
  const { environment } = useEnvironment();
  const formatters = useFormatters();
  const flyout = useFilterFlyout();
  const visible = config.pinned.filter(
    (name) => !options || options[name].length || filters[name]?.length
  );
  const { containerRef, count, isWrapped } = useFittingCount({
    total: flyout.showQuickFilters ? visible.length : 0,
    wrapBelow: 2,
    resetKey: JSON.stringify([environment, visible, filters]),
  });
  const views =
    tab === 'mobileNetwork' || tab === 'mobileSessions' ? undefined : <SavedViewsMenu tab={tab} />;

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
                onOpen?.();
                flyout.open();
              }}
            />
            {views}
          </>
        }
      >
        {(Object.keys(filters).length > 0 || children) && (
          <FacetPills {...facets} setFilter={setFilter} onClear={onClear}>
            {children}
          </FacetPills>
        )}
      </ApplicationTabToolbar>
      {flyout.isOpen && (
        <TabFilterDraft
          key={tab}
          {...facets}
          tab={tab}
          flyout={flyout}
          environments={environments}
          views={views}
          formatters={formatters}
          onApply={onApply}
          isValid={isValid}
        />
      )}
    </>
  );
}

function TabFilterDraft<Name extends string>({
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
