/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback } from 'react';
import type { ReactNode } from 'react';
import { EuiButton, EuiFlexItem } from '@elastic/eui';
import { getEnvironmentLabel } from '@kbn/apm-types';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import {
  MOBILE_FILTERS_URL_PARAM,
  MOBILE_FILTER_NAMES,
  mobileFiltersParam,
  type MobileFilterName,
} from '../../../../common/mobile/mobile_filters';
import { ENVIRONMENT_LABEL } from '../../../components/environment_filter';
import type { FacetConfig } from '../../../components/facet_controls';
import { FilterPill, filterPillText } from '../../../components/filter_pills';
import { FacetToolbar } from '../../../components/tab_filter_toolbar';
import {
  DIGITAL_EXPERIENCE_EBT_ACTIONS,
  DIGITAL_EXPERIENCE_EBT_ELEMENTS,
  MOBILE_APPLICATION_EBT_ELEMENTS,
} from '../../../ebt_constants';
import { useEnvironment } from '../../../hooks/use_environment';
import { resolveFiltersParam } from '../../../hooks/use_filters_param';
import type { UnsavedViewTab } from '../../../hooks/use_filter_scroll';
import { useMobileFilters } from '../../../hooks/use_mobile_filters';
import { useUpdateUrlQuery } from '../../../hooks/use_update_url_query';
import type { MobileViewTab } from '../../../../common/saved_views';
import type { MobileFilterOptions } from '../../../../common/types/mobile';
import { MOBILE_KUERY_PARAMS, useMobileKuery } from './use_mobile_kuery';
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

// A term with no field searches the session's ID, user, install ID and device, so the one bar
// serves both the lookup of a session from a ticket and the filtering by any field.
const MOBILE_SESSIONS_KUERY_PLACEHOLDER = i18n.translate(
  'xpack.digitalExperience.mobile.sessions.kuery.placeholder',
  {
    defaultMessage: 'Search session ID, user, device or KQL',
  }
);

const MOBILE_NETWORK_KUERY_PLACEHOLDER = i18n.translate(
  'xpack.digitalExperience.mobile.network.kuery.placeholder',
  {
    defaultMessage: 'Filter by any field, e.g. attributes.server.address : "api.example.com"',
  }
);

/** The tabs with a toolbar, each with its own KQL query. */
export type MobileToolbarTab = keyof typeof MOBILE_KUERY_PARAMS;

/**
 * The data each tab reads, which its KQL query is on: the sessions on the Overview, the crash
 * and freeze groups on the Crashes tab, the request spans on the Network tab.
 */
export const MOBILE_KUERY_SOURCES: Readonly<Record<MobileToolbarTab, KuerySource>> = {
  overview: {
    indexPattern: ({ mobileSessions }) => mobileSessions,
    timeFieldName: 'start_time',
    placeholder: MOBILE_KUERY_PLACEHOLDER,
  },
  sessions: {
    indexPattern: ({ mobileSessions }) => mobileSessions,
    timeFieldName: 'start_time',
    placeholder: MOBILE_SESSIONS_KUERY_PLACEHOLDER,
  },
  crashes: {
    indexPattern: ({ mobileCrashGroups }) => mobileCrashGroups,
    timeFieldName: 'times',
    placeholder: MOBILE_KUERY_PLACEHOLDER,
  },
  network: {
    indexPattern: ({ traces }) => traces,
    timeFieldName: '@timestamp',
    placeholder: MOBILE_NETWORK_KUERY_PLACEHOLDER,
  },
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
  screen: i18n.translate('xpack.digitalExperience.mobile.filter.screen', {
    defaultMessage: 'Screen',
  }),
};

/** What a filter leaves out, shown where its values are picked; a filter that narrows all has none. */
const FILTER_NOTES: Partial<Record<MobileFilterName, string>> = {
  network: i18n.translate('xpack.digitalExperience.mobile.filter.networkNote', {
    defaultMessage:
      'Keeps the sessions last on these connections: a session that changed connection counts on its last one, and so do its crashes.',
  }),
  screen: i18n.translate('xpack.digitalExperience.mobile.filter.screenNote', {
    defaultMessage:
      'Keeps the sessions that showed these screens, the crashes that happened on them, and the events on them in the Views and rendering panels.',
  }),
};

const FILTER_EBT_ELEMENTS: Readonly<Record<MobileFilterName, string>> = {
  os: MOBILE_APPLICATION_EBT_ELEMENTS.OS_FILTER,
  osVersion: MOBILE_APPLICATION_EBT_ELEMENTS.OS_VERSION_FILTER,
  release: MOBILE_APPLICATION_EBT_ELEMENTS.RELEASE_FILTER,
  device: MOBILE_APPLICATION_EBT_ELEMENTS.DEVICE_FILTER,
  network: MOBILE_APPLICATION_EBT_ELEMENTS.NETWORK_FILTER,
  country: MOBILE_APPLICATION_EBT_ELEMENTS.COUNTRY_FILTER,
  screen: MOBILE_APPLICATION_EBT_ELEMENTS.SCREEN_FILTER,
};

/** The filters shown in the bar; the others are under "All filters". */
const PINNED_FILTER_NAMES = MOBILE_FILTER_NAMES.filter((name) => name !== 'screen');

const MOBILE_FACETS: FacetConfig<MobileFilterName> = {
  prefix: 'digitalExperienceMobileToolbar',
  buttonPrefix: 'digitalExperienceMobileFilter',
  names: MOBILE_FILTER_NAMES,
  pinned: PINNED_FILTER_NAMES,
  labels: FILTER_LABELS,
  elements: FILTER_EBT_ELEMENTS,
  notes: FILTER_NOTES,
  actions: MOBILE_APPLICATION_EBT_ELEMENTS,
};

// The Network tab filters each request by its own connection, so the session note doesn't apply.
const MOBILE_REQUEST_FACETS: FacetConfig<MobileFilterName> = { ...MOBILE_FACETS, notes: undefined };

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
 * Clears the environment, the page's filters and the tab's KQL query, in one history entry so Back
 * restores them all.
 */
const useClearMobileFilters = (tab: MobileToolbarTab): (() => void) => {
  const updateUrlQuery = useUpdateUrlQuery();
  return useCallback(
    () =>
      updateUrlQuery({
        environment: undefined,
        [MOBILE_FILTERS_URL_PARAM]: undefined,
        [MOBILE_KUERY_PARAMS[tab]]: undefined,
      }),
    [updateUrlQuery, tab]
  );
};

/** Whether a mobile tab is filtered, and the button that clears its filters when it is. */
export const useMobileFilterState = (
  tab: MobileToolbarTab
): {
  isFiltered: boolean;
  clearFiltersButton?: ReactNode;
} => {
  const { environment } = useEnvironment();
  const { hasActiveFilters } = useMobileFilters();
  const { kuery } = useMobileKuery(tab);
  const clearFilters = useClearMobileFilters(tab);
  const isFiltered = environment !== undefined || hasActiveFilters || kuery !== undefined;
  return {
    isFiltered,
    clearFiltersButton: isFiltered ? <ClearAllFiltersButton onClear={clearFilters} /> : undefined,
  };
};

/** Each tab's saved views and filter panel; the Network tab has no saved views yet. */
const TOOLBAR_TABS = {
  overview: 'mobileOverview',
  sessions: 'mobileSessions',
  crashes: 'mobileCrashes',
  network: 'mobileNetwork',
} as const satisfies Record<MobileToolbarTab, MobileViewTab | UnsavedViewTab>;

/** Mobile tabs share their facets, but each queries a different set of summaries. */
export function MobileToolbar({
  tab,
  filterOptions,
  environments,
  isLoading,
  onRefresh,
}: {
  /** The tab, whose summaries and URL param its KQL query is on. */
  tab: MobileToolbarTab;
  /**
   * The values to pick from per filter, `undefined` until they load: the sessions' on the
   * Overview, the crashes' on the Crashes tab, which its release and OS filters are on, and the
   * requests' on the Network tab.
   */
  filterOptions: MobileFilterOptions | undefined;
  /** `undefined` until they load. */
  environments: string[] | undefined;
  isLoading: boolean;
  onRefresh: () => void;
}) {
  const { environment, setEnvironment } = useEnvironment();
  const { filters, param, setFilter, setFilters, clearFilters } = useMobileFilters();
  const kueryState = useMobileKuery(tab);

  return (
    <FacetToolbar<MobileFilterName>
      tab={TOOLBAR_TABS[tab]}
      config={tab === 'network' ? MOBILE_REQUEST_FACETS : MOBILE_FACETS}
      filters={filters}
      options={filterOptions}
      setFilter={setFilter}
      onClear={clearFilters}
      isValid={(draft) =>
        resolveFiltersParam(mobileFiltersParam, { filters, param }, draft).isValid
      }
      onApply={(values) =>
        // A missing draft key is a removal, not an unchanged filter.
        setFilters(
          Object.fromEntries(MOBILE_FILTER_NAMES.map((name) => [name, values[name] ?? []]))
        )
      }
      environments={environments}
      isLoading={isLoading}
      onRefresh={onRefresh}
      leading={
        <EuiFlexItem grow css={{ minInlineSize: 300 }}>
          <OverviewSearchBar
            onRefresh={onRefresh}
            source={MOBILE_KUERY_SOURCES[tab]}
            kueryState={kueryState}
          />
        </EuiFlexItem>
      }
    >
      {environment && (
        <FilterPill
          text={filterPillText({
            label: ENVIRONMENT_LABEL,
            values: [getEnvironmentLabel(environment)],
            exclude: false,
          })}
          onRemove={() => setEnvironment(undefined)}
          ebtElement={DIGITAL_EXPERIENCE_EBT_ELEMENTS.ENVIRONMENT_FILTER}
          data-test-subj="digitalExperienceMobileToolbarPill-environment"
        />
      )}
    </FacetToolbar>
  );
}
