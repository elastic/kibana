/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback } from 'react';
import type { ReactNode } from 'react';
import { EuiButton, EuiSpacer } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import {
  MOBILE_FILTERS_URL_PARAM,
  MOBILE_FILTER_NAMES,
  type MobileFilterName,
} from '../../../../common/mobile/mobile_filters';
import { ApplicationTabToolbar } from '../../../components/application_tab_toolbar';
import { FilterPills } from '../../../components/filter_pills';
import { MultiFacetFilter } from '../../../components/multi_facet_filter';
import {
  DIGITAL_EXPERIENCE_EBT_ACTIONS,
  MOBILE_APPLICATION_EBT_ELEMENTS,
} from '../../../ebt_constants';
import { useEnvironment } from '../../../hooks/use_environment';
import { useFormatters } from '../../../hooks/use_formatters';
import { useMobileFilters } from '../../../hooks/use_mobile_filters';
import { useUpdateUrlQuery } from '../../../hooks/use_update_url_query';
import type { MobileFilterOptions } from '../../../../common/types/mobile';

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

const ClearFiltersButton = ({ onClear }: { onClear: () => void }) => (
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

/** Clears the environment and the page's filters, in one history entry so Back restores them all. */
const useClearMobileFilters = (): (() => void) => {
  const updateUrlQuery = useUpdateUrlQuery();
  return useCallback(
    () => updateUrlQuery({ environment: undefined, [MOBILE_FILTERS_URL_PARAM]: undefined }),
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
  const clearFilters = useClearMobileFilters();
  const isFiltered = environment !== undefined || hasActiveFilters;
  return {
    isFiltered,
    clearFiltersButton: isFiltered ? <ClearFiltersButton onClear={clearFilters} /> : undefined,
  };
};

/**
 * The toolbar every mobile tab shares: the environment, release, OS, OS version, device, network
 * and country filters, kept in the URL so a reload or a shared link keeps them, the date picker,
 * and the selected values as pills below. Country shows once some session has one.
 */
export function MobileToolbar({
  filterOptions,
  environments,
  isLoading,
  onRefresh,
}: {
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
  // The pills are the page's filters, so clearing them keeps the environment, as the Overview's do.
  const { filters, setFilter, clearFilters, hasActiveFilters } = useMobileFilters();
  // GeoIP needs the ingest pipeline, so without it no session has a country to pick.
  const isShown = (name: MobileFilterName): boolean =>
    name !== 'country' ||
    filterOptions === undefined ||
    filterOptions.country.length > 0 ||
    (filters.country?.length ?? 0) > 0;

  return (
    <>
      <ApplicationTabToolbar
        environments={environments}
        isLoading={isLoading}
        onRefresh={onRefresh}
        filters={MOBILE_FILTER_NAMES.filter(isShown).map((name) => {
          const buckets = filterOptions?.[name];
          return (
            <MultiFacetFilter
              key={name}
              data-test-subj={FILTER_TEST_SUBJECTS[name]}
              ebtElement={FILTER_EBT_ELEMENTS[name]}
              label={FILTER_LABELS[name]}
              note={FILTER_NOTES[name]}
              buckets={buckets ?? []}
              values={filters[name] ?? []}
              onChange={(values) => setFilter(name, values)}
              formatters={formatters}
              isLoading={isLoading && !buckets}
            />
          );
        })}
      />
      {hasActiveFilters && (
        <>
          <EuiSpacer size="s" />
          <FilterPills
            names={MOBILE_FILTER_NAMES}
            labels={FILTER_LABELS}
            ebtElements={FILTER_EBT_ELEMENTS}
            clearEbtElement={MOBILE_APPLICATION_EBT_ELEMENTS.CLEAR_FILTERS}
            testSubjPrefix="digitalExperienceMobileToolbar"
            filters={filters}
            setFilter={setFilter}
            onClear={clearFilters}
          />
        </>
      )}
    </>
  );
}
