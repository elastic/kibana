/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { omit } from 'lodash';
import { EuiFlexItem, EuiSpacer } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { OVERVIEW_FILTER_NAMES, URL_FILTER_NAMES } from '../../../common/overview_filters';
import {
  decodeTabFacets,
  ERROR_FILTER_NAMES,
  type ErrorFilterName,
} from '../../../common/tab_facets';
import type { FacetConfig } from '../../components/facet_controls';
import { LoadErrorPrompt } from '../../components/load_error_prompt';
import { TabFilterToolbar } from '../../components/tab_filter_toolbar';
import { ERRORS_EBT_ELEMENTS } from '../../ebt_constants';
import { useDigitalExperienceParams } from '../../hooks/use_digital_experience_params';
import { useEnvironment } from '../../hooks/use_environment';
import { useLastTabOptions } from '../../hooks/use_last_environments';
import { useOverviewFilters } from '../../hooks/use_overview_filters';
import { useOverviewKuery } from '../../hooks/use_overview_search';
import { UnappliedFiltersNote } from '../../components/unapplied_filters_note';
import { useQueryParam } from '../../hooks/use_query_param';
import {
  FILTER_LABELS,
  FILTER_EBT_ELEMENTS,
} from '../application_details/otel_overview/components/overview_filter_labels';
import { OverviewSearchBar } from '../application_details/otel_overview/components/overview_search_bar';
import { JsErrorsPanel } from './components/js_errors_panel';
import { useApplicationErrors } from './hooks/use_application_errors';

/** Shown on the Errors tab and in place of the Overview's top errors. */
export const ERRORS_FETCH_ERROR_TITLE = i18n.translate(
  'xpack.digitalExperience.errors.fetchErrorTitle',
  { defaultMessage: 'Could not load the errors' }
);

const ERROR_FILTERS: FacetConfig<ErrorFilterName> = {
  prefix: 'digitalExperienceErrors',
  buttonPrefix: 'digitalExperienceErrorsFilter',
  names: ERROR_FILTER_NAMES,
  pinned: ['errorType', 'appVersion', 'browser', 'os', 'country'],
  labels: {
    ...FILTER_LABELS,
    errorType: i18n.translate('xpack.digitalExperience.errors.filters.typeLabel', {
      defaultMessage: 'Error type',
    }),
  },
  elements: { ...FILTER_EBT_ELEMENTS, errorType: ERRORS_EBT_ELEMENTS.ERROR_TYPE_FILTER },
  actions: ERRORS_EBT_ELEMENTS,
};

/** The filters the Errors tab applies: the exceptions carry the route of their page, no URL. */
const APPLIED_FILTER_NAMES = OVERVIEW_FILTER_NAMES.filter(
  (name) => !URL_FILTER_NAMES.some((url) => url === name)
);

const ERRORS_TAB_LABEL = i18n.translate('xpack.digitalExperience.errors.tabLabel', {
  defaultMessage: 'Errors',
});

const URL_FILTER_REASON = i18n.translate('xpack.digitalExperience.errors.urlFilterReason', {
  defaultMessage: 'errors carry the route of their page but no URL. Filter by page instead.',
});

export function ErrorsTab({ serviceName }: { serviceName: string }) {
  const {
    query: { errorFacets },
  } = useDigitalExperienceParams('/{serviceName}/errors');
  const { response, isLoading, error, refresh } = useApplicationErrors(serviceName, {
    errorFacets,
    includeFilterOptions: true,
    includeImpact: true,
  });
  const { environment } = useEnvironment();
  const selection = useQueryParam('errorGroup');
  const options = useLastTabOptions(serviceName, response);
  const { filters } = useOverviewFilters();
  const { kuery } = useOverviewKuery();
  const errorFilters = omit(filters, URL_FILTER_NAMES);

  return (
    <>
      <EuiSpacer size="m" />
      <TabFilterToolbar<ErrorFilterName>
        tab="errors"
        config={ERROR_FILTERS}
        filters={{ ...errorFilters, ...decodeTabFacets('errors', errorFacets) }}
        options={error ? undefined : options?.filterOptions}
        leading={
          <EuiFlexItem grow css={{ minInlineSize: 300 }}>
            <OverviewSearchBar onRefresh={refresh} />
          </EuiFlexItem>
        }
        environments={options?.environments}
        isLoading={isLoading}
        onRefresh={refresh}
      />
      <UnappliedFiltersNote
        tab={ERRORS_TAB_LABEL}
        filters={filters}
        appliedFilters={APPLIED_FILTER_NAMES}
        reason={URL_FILTER_REASON}
        data-test-subj="digitalExperienceErrorsUnappliedFiltersNote"
      />
      <EuiSpacer size="m" />
      {error ? (
        <LoadErrorPrompt
          data-test-subj="digitalExperienceErrorsError"
          retryDataTestSubj="digitalExperienceErrorsRetry"
          retryEbtElement={ERRORS_EBT_ELEMENTS.RETRY}
          title={ERRORS_FETCH_ERROR_TITLE}
          error={error}
          onRetry={refresh}
        />
      ) : (
        <JsErrorsPanel
          selection={selection}
          errors={response?.errors ?? []}
          summary={response?.summary}
          hasMoreErrors={response?.hasMoreErrors}
          histogramRange={response?.histogramRange}
          isLoading={isLoading}
          serviceName={serviceName}
          environment={environment}
          filters={errorFilters}
          kuery={kuery}
        />
      )}
    </>
  );
}
