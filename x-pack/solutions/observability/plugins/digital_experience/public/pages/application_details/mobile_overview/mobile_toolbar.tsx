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
import type { FacetBucket } from '../../../../common/sessions';
import type { MobileKpisResponse } from '../../../../common/types/mobile';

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
  network: i18n.translate('xpack.digitalExperience.mobile.filter.network', {
    defaultMessage: 'Network',
  }),
};

/** What a filter leaves out, shown where its values are picked; a filter that narrows all has none. */
const FILTER_NOTES: Partial<Record<MobileFilterName, string>> = {
  network: i18n.translate('xpack.digitalExperience.mobile.filter.networkNote', {
    defaultMessage:
      'Keeps the events sent on these connections, so a session that changed connection counts once for each. A crash counts on the connection of the launch that sent it, which may differ from the one it happened on. The errors EDOT iOS records on HTTP requests carry no connection, so the error rate leaves them out.',
  }),
};

const FILTER_EBT_ELEMENTS: Readonly<Record<MobileFilterName, string>> = {
  os: MOBILE_APPLICATION_EBT_ELEMENTS.OS_FILTER,
  osVersion: MOBILE_APPLICATION_EBT_ELEMENTS.OS_VERSION_FILTER,
  release: MOBILE_APPLICATION_EBT_ELEMENTS.RELEASE_FILTER,
  network: MOBILE_APPLICATION_EBT_ELEMENTS.NETWORK_FILTER,
};

const FILTER_TEST_SUBJECTS: Readonly<Record<MobileFilterName, string>> = {
  os: 'digitalExperienceMobileOsFilter',
  osVersion: 'digitalExperienceMobileOsVersionFilter',
  release: 'digitalExperienceMobileReleaseFilter',
  network: 'digitalExperienceMobileNetworkFilter',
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
 * The toolbar every mobile tab shares: the environment, OS, OS version, release and network
 * filters, kept in the URL so a reload or a shared link keeps them, the date picker, and the
 * selected values as pills below. The options come from the KPIs, unless a tab gives its own.
 */
export function MobileToolbar({
  kpis,
  options = {},
  environmentOptions,
  isLoading,
  onRefresh,
}: {
  kpis: MobileKpisResponse | undefined;
  /**
   * The values to pick from instead of the KPIs', per filter, `buckets` undefined until they load:
   * the Crashes tab's, the values that crashed, which its filters are on.
   */
  options?: Partial<Record<MobileFilterName, { buckets: FacetBucket[] | undefined }>>;
  /** The environments to pick from instead of the KPIs', `environments` undefined until they load. */
  environmentOptions?: { environments: string[] | undefined };
  isLoading: boolean;
  onRefresh: () => void;
}) {
  const kpiBuckets: Readonly<Record<MobileFilterName, FacetBucket[] | undefined>> = {
    os: kpis?.osNames,
    osVersion: kpis?.osVersions,
    release: kpis?.releases,
    network: kpis?.networkTypes,
  };
  // Never the KPIs' options when the tab has its own, even before they load or when they fail.
  const bucketsOf = (name: MobileFilterName): FacetBucket[] | undefined => {
    const own = options[name];
    return own ? own.buckets : kpiBuckets[name];
  };
  const environments = environmentOptions ? environmentOptions.environments : kpis?.environments;
  const formatters = useFormatters();
  const { filters, setFilter, hasActiveFilters } = useMobileFilters();
  const clearFilters = useClearMobileFilters();

  return (
    <>
      <ApplicationTabToolbar
        environments={environments}
        isLoading={isLoading}
        onRefresh={onRefresh}
        filters={MOBILE_FILTER_NAMES.map((name) => {
          const buckets = bucketsOf(name);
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
