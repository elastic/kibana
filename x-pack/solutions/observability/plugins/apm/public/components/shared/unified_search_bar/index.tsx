/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import React, { useCallback, useEffect, useRef } from 'react';
import { i18n } from '@kbn/i18n';
import type { Filter, Query, TimeRange } from '@kbn/es-query';
import {
  fromKueryExpression,
  getKqlFieldNamesFromExpression,
  toElasticsearchQuery,
} from '@kbn/es-query';
import { useHistory, useLocation } from 'react-router-dom';
import { usePerformanceContext } from '@kbn/ebt-tools/react';
import deepEqual from 'fast-deep-equal';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import qs from 'query-string';
import type { DataView } from '@kbn/data-plugin/common';
import { UI_SETTINGS } from '@kbn/data-plugin/common';
import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import type { OnRefreshChangeProps } from '@elastic/eui/src/components/date_picker/types';
import type { UIProcessorEvent } from '../../../../common/processor_event';
import type { TimePickerTimeDefaults } from '../date_picker/typings';
import { DEFAULT_REFRESH_INTERVAL } from './constants';
import type { ApmPluginStartDeps, ApmServices } from '../../../plugin';
import { useApmPluginContext } from '../../../context/apm_plugin/use_apm_plugin_context';
import { useAdHocApmDataView } from '../../../hooks/use_adhoc_apm_data_view';
import { useProcessorEvent } from '../../../hooks/use_processor_event';
import { fromQuery, toQuery } from '../links/url_helpers';
import { useApmParams } from '../../../hooks/use_apm_params';
import { getBoolFilter } from '../get_bool_filter';
import { useLegacyUrlParams } from '../../../context/url_params_context/use_url_params';
import { clearCache } from '../../../services/rest/call_api';
import { useTimeRangeId } from '../../../context/time_range_id/use_time_range_id';
import { toBoolean, toNumber } from '../../../context/url_params_context/helpers';
import { SearchQueryActions } from '../../../services/telemetry';

function useSearchBarParams(defaultKuery?: string) {
  const { path, query } = useApmParams('/*');
  const urlKuery = 'kuery' in query ? query.kuery : undefined;
  const serviceName = 'serviceName' in path ? path.serviceName : undefined;
  const groupId = 'groupId' in path ? path.groupId : undefined;
  const environment = 'environment' in query ? query.environment : undefined;
  const refreshIntervalFromUrl =
    'refreshInterval' in query ? toNumber(query.refreshInterval) : DEFAULT_REFRESH_INTERVAL;
  const refreshPausedFromUrl = 'refreshPaused' in query ? query.refreshPaused : 'true';

  return {
    kuery: urlKuery
      ? {
          query: defaultKuery || urlKuery,
          language: 'kuery',
        }
      : undefined,
    serviceName,
    groupId,
    environment,
    refreshPausedFromUrl,
    refreshIntervalFromUrl,
  };
}

function useUrlTimeRange(defaultTimeRange: TimeRange) {
  const location = useLocation();
  const query = qs.parse(location.search);

  const isDateRangeSet = 'rangeFrom' in query && 'rangeTo' in query;

  if (isDateRangeSet) {
    return {
      from: query.rangeFrom,
      to: query.rangeTo,
    };
  }
  return defaultTimeRange;
}

function getSearchBarPlaceholder(searchbarPlaceholder?: string, processorEvent?: UIProcessorEvent) {
  const examples = {
    transaction: 'transaction.duration.us > 300000',
    error: 'http.response.status_code >= 400',
    metric: 'process.pid = "1234"',
    defaults: 'transaction.duration.us > 300000 AND http.response.status_code >= 400',
  };
  const example = examples[processorEvent || 'defaults'];

  return (
    searchbarPlaceholder ??
    i18n.translate('xpack.apm.unifiedSearchBar.placeholder', {
      defaultMessage: `Search {event, select,
            transaction {transactions}
            metric {metrics}
            error {errors}
            other {transactions, errors and metrics}
          } (E.g. {queryExample})`,
      values: {
        queryExample: example,
        event: processorEvent,
      },
    })
  );
}

function convertKueryToEsQuery(kuery: string, dataView?: DataView) {
  const ast = fromKueryExpression(kuery);
  return toElasticsearchQuery(ast, dataView);
}

export function UnifiedSearchBar({
  placeholder,
  value,
  showDatePicker = true,
  showQueryInput = true,
  showFilterBar = false,
  showSubmitButton = true,
  isClearable = true,
  boolFilter,
}: {
  placeholder?: string;
  value?: string;
  showDatePicker?: boolean;
  showQueryInput?: boolean;
  showFilterBar?: boolean;
  showSubmitButton?: boolean;
  isClearable?: boolean;
  boolFilter?: QueryDslQueryContainer[];
}) {
  const {
    unifiedSearch: {
      ui: { SearchBar },
    },
    core,
  } = useApmPluginContext();
  const { services } = useKibana<ApmPluginStartDeps & ApmServices>();
  const {
    data: {
      query: { queryString: queryStringService, timefilter: timeFilterService },
    },
    telemetry,
  } = services;

  const { kuery, serviceName, environment, groupId, refreshPausedFromUrl, refreshIntervalFromUrl } =
    useSearchBarParams(value);
  const { onPageRefreshStart } = usePerformanceContext();
  const timePickerTimeDefaults = core?.uiSettings?.get<TimePickerTimeDefaults>(
    UI_SETTINGS.TIMEPICKER_TIME_DEFAULTS
  );
  const urlTimeRange = useUrlTimeRange(timePickerTimeDefaults);

  const syncSearchBarWithUrl = useCallback(() => {
    // Sync Kuery params with Search Bar
    if (kuery && !deepEqual(queryStringService.getQuery(), kuery)) {
      queryStringService.setQuery(kuery);
    }
    // On page navigation the search bar persists the state where as the url is cleared, hence we need to clear the search bar
    if (!kuery) {
      queryStringService.clearQuery();
    }
    // Sync Time Range with Search Bar
    timeFilterService.timefilter.setTime(urlTimeRange as TimeRange);

    // Sync Auto refresh interval with Search Bar
    const refreshInterval = {
      pause: toBoolean(refreshPausedFromUrl),
      value: refreshIntervalFromUrl,
    };
    timeFilterService.timefilter.setRefreshInterval(refreshInterval);
  }, [
    kuery,
    queryStringService,
    refreshIntervalFromUrl,
    refreshPausedFromUrl,
    timeFilterService.timefilter,
    urlTimeRange,
  ]);

  useEffect(() => {
    syncSearchBarWithUrl();
  }, [syncSearchBarWithUrl]);

  const hasSyncedWithUrl = useRef(false);
  useEffect(() => {
    hasSyncedWithUrl.current = true;
    return () => {
      hasSyncedWithUrl.current = false;
    };
  }, []);

  const location = useLocation();
  const history = useHistory();
  const { dataView } = useAdHocApmDataView();
  const { urlParams } = useLegacyUrlParams();
  const processorEvent = useProcessorEvent();
  const { incrementTimeRangeId, isAutoRefreshPaused } = useTimeRangeId();
  const searchbarPlaceholder = getSearchBarPlaceholder(placeholder, processorEvent);

  const customFilters =
    boolFilter ??
    getBoolFilter({
      groupId,
      processorEvent,
      serviceName,
      environment,
      urlParams,
    });

  const filtersForSearchBarSuggestions = customFilters.map((filter) => {
    return {
      query: filter,
    } as Filter;
  });

  const doRefresh = () => {
    clearCache();
    incrementTimeRangeId();
    onPageRefreshStart();
  };

  // onAutoRefresh is wired to the SearchBar timer tick — guard it so the timer
  // fires silently while a flyout is open. doRefresh is kept unguarded for the
  // handleSubmit path where the user explicitly requests a refresh.
  const onAutoRefresh = () => {
    if (isAutoRefreshPaused) return;
    doRefresh();
  };

  const onRefreshChange = ({ isPaused, refreshInterval }: Partial<OnRefreshChangeProps>) => {
    const existingQueryParams = toQuery(location.search);
    const updatedQueryParams = {
      ...existingQueryParams,
      refreshPaused: isPaused,
      refreshInterval,
    };

    history.push({
      ...location,
      search: fromQuery(updatedQueryParams),
    });
  };
  const handleSubmit = (payload: { dateRange: TimeRange; query?: Query }, isUpdate?: boolean) => {
    let action = SearchQueryActions.Submit;
    const { dateRange, query } = payload;
    const { from: rangeFrom, to: rangeTo } = dateRange;
    const expression = query?.query ?? kuery?.query ?? '';

    // Default behaviors submit global state on mount and echo changes from URL sync.
    if (
      isUpdate &&
      (!hasSyncedWithUrl.current ||
        (rangeFrom === urlTimeRange?.from &&
          rangeTo === urlTimeRange?.to &&
          expression === (kuery?.query ?? '')))
    ) {
      return;
    }

    if (typeof expression !== 'string') {
      return;
    }

    try {
      const res = convertKueryToEsQuery(expression, dataView);
      if (!res) {
        return;
      }
      const kueryFields = getKqlFieldNamesFromExpression(expression);

      const existingQueryParams = toQuery(location.search);
      const updatedQueryWithTime = {
        ...existingQueryParams,
        rangeFrom,
        rangeTo,
      };
      const newSearchParams = {
        ...updatedQueryWithTime,
        kuery: expression,
      };

      if (isUpdate) {
        history.push({
          ...location,
          search: fromQuery(newSearchParams),
        });
      } else {
        action = SearchQueryActions.Refresh;
        doRefresh();
      }
      telemetry.reportSearchQuerySubmitted({
        kueryFields,
        action,
        timerange: `${rangeFrom} - ${rangeTo}`,
      });
    } catch (e) {
      console.log('Invalid kuery syntax'); // eslint-disable-line no-console
    }
  };

  return (
    // Don't remove nor change the attribute
    // It's used to identify the unified search bar in the DOM (for the size to be correct)
    // See use_secondary_filters_width_style.ts for more details
    <div data-apm-unified-search-root={true}>
      <SearchBar
        appName={i18n.translate('xpack.apm.appName', {
          defaultMessage: 'APM',
        })}
        iconType="magnify"
        placeholder={searchbarPlaceholder}
        useDefaultBehaviors={true}
        indexPatterns={dataView ? [dataView] : undefined}
        showQueryInput={showQueryInput}
        showQueryMenu={false}
        showFilterBar={showFilterBar}
        showDatePicker={showDatePicker}
        showSubmitButton={showSubmitButton}
        displayStyle="inPage"
        onQuerySubmit={handleSubmit}
        onRefresh={onAutoRefresh}
        onRefreshChange={onRefreshChange}
        isClearable={isClearable}
        dataTestSubj="apmUnifiedSearchBar"
        filtersForSuggestions={filtersForSearchBarSuggestions}
      />
    </div>
  );
}
