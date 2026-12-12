/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback } from 'react';
import type { ReactNode } from 'react';
import { EuiButton } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import {
  MOBILE_FILTERS_URL_PARAM,
  MOBILE_FILTER_NAMES,
  type MobileFilterName,
} from '../../../../common/mobile/mobile_filters';
import { ApplicationTabToolbar } from '../../../components/application_tab_toolbar';
import { ClearFiltersButton } from '../../../components/clear_filters_button';
import { MultiFacetFilter, NO_COUNTRY_VALUES } from '../../../components/multi_facet_filter';
import {
  DIGITAL_EXPERIENCE_EBT_ACTIONS,
  MOBILE_APPLICATION_EBT_ELEMENTS,
} from '../../../ebt_constants';
import { useEnvironment } from '../../../hooks/use_environment';
import { useFormatters } from '../../../hooks/use_formatters';
import { useMobileFilters } from '../../../hooks/use_mobile_filters';
import { useOverviewKuery } from '../../../hooks/use_overview_search';
import { useUpdateUrlQuery } from '../../../hooks/use_update_url_query';
import type { MobileFilterOptions } from '../../../../common/types/mobile';
import {
  OverviewSearchBar,
  type KuerySource,
} from '../otel_overview/components/overview_search_bar';

const MOBILE_KUERY_PLACEHOLDER = i18n.translate(
  'xpack.digitalExperience.mobile.kuery.placeholder',
  {
    defaultMessage: 'Filter by any field, e.g. device.model : "Pixel 8"',
  }
);

/** The session summaries, which the Overview's panels read. */
export const MOBILE_SESSIONS_KUERY_SOURCE: KuerySource = {
  indexPattern: ({ mobileSessions }) => mobileSessions,
  timeFieldName: 'start_time',
  placeholder: MOBILE_KUERY_PLACEHOLDER,
};

/** The crash and freeze group summaries, which the Crashes tab reads. */
export const MOBILE_CRASH_GROUPS_KUERY_SOURCE: KuerySource = {
  indexPattern: ({ mobileCrashGroups }) => mobileCrashGroups,
  timeFieldName: 'times',
  placeholder: MOBILE_KUERY_PLACEHOLDER,
};

const FILTER_LABELS: Readonly<Record<MobileFilterName, string>> = {
  os: i18n.translate('xpack.digitalExperience.mobile.filter.os', {
    defaultMessage: 'OS',
  }),
  osVersion: i18n.translate('xpack.digitalExperience.mobile.filter.osVersion', {
    defaultMessage: 'OS version',
  }),
  release: i18n.translate('xpack.digitalExperience.mobile.filter.release', {
    defaultMessage: 'Release',
  }),
  device: i18n.translate('xpack.digitalExperience.mobile.filter.device', {
    defaultMessage: 'Device',
  }),
  network: i18n.translate('xpack.digitalExperience.mobile.filter.network', {
    defaultMessage: 'Network',
  }),
  country: i18n.translate('xpack.digitalExperience.mobile.filter.country', {
    defaultMessage: 'Country',
  }),
};

/** What a filter leaves out, shown where its values are picked; a filter that narrows all has none. */
const FILTER_NOTES: Partial<Record<MobileFilterName, string>> = {
  network: i18n.translate('xpack.digitalExperience.mobile.filter.networkNote', {
    defaultMessage:
      'Keeps the sessions last on these connections: a session that changed connection counts on its last one, and so do its crashes.',
  }),
};

const FILTER_EBT_ELEMENTS: Readonly<Record<MobileFilterName, string>> = {
  os: MOBILE_APPLICATION_EBT_ELEMENTS.OS_FILTER,
  osVersion: MOBILE_APPLICATION_EBT_ELEMENTS.OS_VERSION_FILTER,
  release: MOBILE_APPLICATION_EBT_ELEMENTS.RELEASE_FILTER,
  device: MOBILE_APPLICATION_EBT_ELEMENTS.DEVICE_FILTER,
  network: MOBILE_APPLICATION_EBT_ELEMENTS.NETWORK_FILTER,
  country: MOBILE_APPLICATION_EBT_ELEMENTS.COUNTRY_FILTER,
};

const FILTER_TEST_SUBJECTS: Readonly<Record<MobileFilterName, string>> = {
  os: 'digitalExperienceMobileOsFilter',
  osVersion: 'digitalExperienceMobileOsVersionFilter',
  release: 'digitalExperienceMobileReleaseFilter',
  device: 'digitalExperienceMobileDeviceFilter',
  network: 'digitalExperienceMobileNetworkFilter',
  country: 'digitalExperienceMobileCountryFilter',
};

const ClearAllFiltersButton = ({ onClear }: { onClear: () => void }) => (
  <EuiButton
    data-test-subj="digitalExperienceMobileClearFilters"
    {...getEbtProps({
      action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CLEAR_FILTERS,
      element: MOBILE_APPLICATION_EBT_ELEMENTS.CLEAR_FILTERS,
    })}
    onClick={onClear}
  >
    {i18n.translate('xpack.digitalExperience.mobile.clearFilters', {
      defaultMessage: 'Clear filters',
    })}
  </EuiButton>
);

/**
 * Clears the environment, the page's filters and the KQL query, in one history entry so Back
 * restores them all.
 */
const useClearMobileFilters = (): (() => void) => {
  const updateUrlQuery = useUpdateUrlQuery();
  return useCallback(
    () =>
      updateUrlQuery({
        environment: undefined,
        [MOBILE_FILTERS_URL_PARAM]: undefined,
        kuery: undefined,
      }),
    [updateUrlQuery]
  );
};

/** Whether a mobile tab is filtered, and the button that clears its filters when it is. */
export const useMobileFilterState = (): {
  isFiltered: boolean;
  clearFiltersButton?: ReactNode;
} => {
  const { environment } = useEnvironment();
  const { hasActiveFilters } = useMobileFilters();
  const { kuery } = useOverviewKuery();
  const clearFilters = useClearMobileFilters();
  const isFiltered = environment !== undefined || hasActiveFilters || kuery !== undefined;
  return {
    isFiltered,
    clearFiltersButton: isFiltered ? <ClearAllFiltersButton onClear={clearFilters} /> : undefined,
  };
};

/**
 * The toolbar every mobile tab shares: the KQL bar and the date picker, then the environment,
 * release, OS, OS version, device, network and country filters and the button that clears them,
 * all kept in the URL so a reload or a shared link keeps them. Every filter always shows, so the
 * row does not move as the values load.
 */
export function MobileToolbar({
  kuerySource,
  filterOptions,
  environments,
  isLoading,
  onRefresh,
}: {
  /** The summaries the tab reads, which the KQL query is on. */
  kuerySource: KuerySource;
  /**
   * The values to pick from per filter, `undefined` until they load: the sessions' on the
   * Overview, the crashes' on the Crashes tab, which its release and OS filters are on.
   */
  filterOptions: MobileFilterOptions | undefined;
  /** `undefined` until they load. */
  environments: string[] | undefined;
  isLoading: boolean;
  onRefresh: () => void;
}) {
  const formatters = useFormatters();
  // These are the page's filters, so clearing them keeps the environment, as the Overview's do.
  const { filters, setFilter, clearFilters, hasActiveFilters } = useMobileFilters();

  return (
    <ApplicationTabToolbar
      environments={environments}
      isLoading={isLoading}
      onRefresh={onRefresh}
      searchBar={<OverviewSearchBar onRefresh={onRefresh} source={kuerySource} />}
      filters={MOBILE_FILTER_NAMES.map((name) => {
        const buckets = filterOptions?.[name];
        return (
          <MultiFacetFilter
            key={name}
            data-test-subj={FILTER_TEST_SUBJECTS[name]}
            ebtElement={FILTER_EBT_ELEMENTS[name]}
            label={FILTER_LABELS[name]}
            note={FILTER_NOTES[name]}
            emptyMessage={name === 'country' ? NO_COUNTRY_VALUES : undefined}
            buckets={buckets ?? []}
            values={filters[name] ?? []}
            onChange={(values) => setFilter(name, values)}
            formatters={formatters}
            isLoading={isLoading && !buckets}
          />
        );
      })}
      clearFilters={
        <ClearFiltersButton
          onClear={clearFilters}
          isDisabled={!hasActiveFilters}
          ebtElement={MOBILE_APPLICATION_EBT_ELEMENTS.CLEAR_FILTERS}
          data-test-subj="digitalExperienceMobileToolbarClearFilters"
        />
      }
    />
  );
}
