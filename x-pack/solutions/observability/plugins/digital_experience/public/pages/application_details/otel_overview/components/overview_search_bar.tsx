/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { EuiFormErrorText, EuiSkeletonRectangle, useEuiTheme } from '@elastic/eui';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import type { Query } from '@kbn/es-query';
import { i18n } from '@kbn/i18n';
import type { StatefulSearchBarProps } from '@kbn/unified-search-plugin/public';
import { DIGITAL_EXPERIENCE_FEATURE_ID } from '../../../../../common/feature';
import { translateKuery } from '../../../../../common/kuery';
import type { DigitalExperienceIndices } from '../../../../../common/indices';
import { OVERVIEW_KUERY_MAX_LENGTH } from '../../../../../common/overview_filters';
import { useKibanaServices } from '../../../../hooks/use_kibana_services';
import { useIndices } from '../../../../hooks/use_indices';
import { useOverviewKuery } from '../../../../hooks/use_overview_search';

type OnQuerySubmit = NonNullable<StatefulSearchBarProps['onQuerySubmit']>;

type AdHocDataView = Awaited<ReturnType<DataPublicPluginStart['dataViews']['create']>>;

/** The data a KQL bar reads, which its suggestions come from. */
export interface KuerySource {
  indexPattern: (indices: DigitalExperienceIndices) => string;
  /** The field the suggestions of values narrow to the time range by. */
  timeFieldName: string;
  placeholder: string;
}

/** The EDOT Browser logs and traces, which the web Overview's KQL query reads. */
const OTEL_SOURCE: KuerySource = {
  indexPattern: ({ logs, traces }) => `${logs},${traces}`,
  timeFieldName: '@timestamp',
  placeholder: i18n.translate('xpack.digitalExperience.overview.kuery.placeholder', {
    defaultMessage: 'Filter by any field, e.g. user_agent.name : "Chrome"',
  }),
};

/** The height of the bar, which its skeleton and its place keep until it renders. */
const BAR_BLOCK_SIZE = '32px';

/**
 * The ad hoc data view of each source per data views service, kept for the page's life: the
 * Overview mounts the bar again when it is back from another tab, and a data view asks Elasticsearch
 * for the fields of every index. Nothing is kept when there is no data view to make yet.
 */
const dataViewsOfService = new WeakMap<
  DataPublicPluginStart['dataViews'],
  Map<string, Promise<AdHocDataView | undefined>>
>();

const getSourceDataView = (
  dataViews: DataPublicPluginStart['dataViews'],
  title: string,
  timeFieldName: string
): Promise<AdHocDataView | undefined> => {
  const ofService = dataViewsOfService.get(dataViews) ?? new Map();
  dataViewsOfService.set(dataViews, ofService);
  const cached = ofService.get(title);
  if (cached) {
    return cached;
  }
  const created = dataViews
    .create({ title, timeFieldName }, undefined, false)
    // No matching indices yet: there is nothing to suggest, and the next mount tries again.
    .catch(() => undefined)
    .then((dataView) => {
      if (!dataView) {
        ofService.delete(title);
      }
      return dataView;
    });
  ofService.set(title, created);
  return created;
};

/** What is wrong with the query, the same as the routes would answer with a 400. */
const kueryErrorOf = (kuery: string): string | undefined => {
  // The URL drops a longer query, and the tab would lose its previous search with it.
  if (kuery.length > OVERVIEW_KUERY_MAX_LENGTH) {
    return i18n.translate('xpack.digitalExperience.overview.kuery.tooLong', {
      defaultMessage: 'The query must be at most {maxLength} characters',
      values: { maxLength: OVERVIEW_KUERY_MAX_LENGTH },
    });
  }
  const translation = translateKuery(kuery);
  return 'issue' in translation ? translation.issue : undefined;
};

/**
 * The Overview's KQL bar, rendered by Unified Search so it follows Kibana's settings; the date
 * picker is a control of its own. The bar suggests the fields and values of its source (the OTel
 * indices by default) through an ad hoc data view, which is never saved; without one, e.g. before
 * the first data arrives, it still takes KQL.
 */
export function OverviewSearchBar({
  onRefresh,
  source = OTEL_SOURCE,
  kueryState,
}: {
  onRefresh: () => void;
  source?: KuerySource;
  /** The query and its setter, the URL's `kuery` param by default. */
  kueryState?: { kuery: string | undefined; setKuery: (kuery: string) => void };
}) {
  const { euiTheme } = useEuiTheme();
  const { indexPattern, timeFieldName, placeholder } = source;
  const overviewKuery = useOverviewKuery();
  const { unifiedSearch, data } = useKibanaServices();
  const { kuery, setKuery } = kueryState ?? overviewKuery;
  const { indices, isLoading: isIndicesLoading } = useIndices();
  const [kueryError, setKueryError] = useState<string>();
  const [dataViewState, setDataViewState] = useState<{ dataView?: AdHocDataView }>();

  const dataViewTitle = indexPattern(indices);
  useEffect(() => {
    // The suggestions are of the indices the views read, remote clusters' included.
    if (isIndicesLoading) {
      return;
    }
    let isCurrent = true;
    getSourceDataView(data.dataViews, dataViewTitle, timeFieldName).then((dataView) => {
      if (isCurrent) {
        setDataViewState({ dataView });
      }
    });
    return () => {
      isCurrent = false;
    };
  }, [data.dataViews, dataViewTitle, timeFieldName, isIndicesLoading]);

  const onQuerySubmit = useCallback<OnQuerySubmit>(
    ({ query }) => {
      const nextKuery = typeof query?.query === 'string' ? query.query.trim() : '';
      const error = nextKuery === '' ? undefined : kueryErrorOf(nextKuery);
      setKueryError(error);
      if (error) {
        return;
      }
      if (nextKuery === (kuery ?? '')) {
        onRefresh();
        return;
      }
      setKuery(nextKuery);
    },
    [kuery, setKuery, onRefresh]
  );

  // Kept between renders: the bar resets what is being typed when its query prop changes.
  const query = useMemo<Query>(() => ({ query: kuery ?? '', language: 'kuery' }), [kuery]);

  // Waits for the data view: a bar that gets its fields later starts over, and drops what is being
  // typed. The skeleton is as tall as the bar, so the page does not move.
  if (!dataViewState) {
    return (
      <EuiSkeletonRectangle
        width="100%"
        height={BAR_BLOCK_SIZE}
        borderRadius="m"
        data-test-subj="digitalExperienceOverviewSearchBarLoading"
      />
    );
  }

  return (
    // The outer box keeps the bar's place while the focused bar floats over the toolbar, so the
    // page doesn't shift when it loses focus and the click that blurs it lands where it was aimed.
    <div
      css={{ minBlockSize: BAR_BLOCK_SIZE, inlineSize: '100%' }}
      data-test-subj="digitalExperienceOverviewSearch"
    >
      <div
        css={{
          '&:focus-within': {
            position: 'absolute',
            insetBlockStart: 0,
            insetInlineStart: 0,
            inlineSize: '100%',
            zIndex: Number(euiTheme.levels.content) + 1,
            backgroundColor: euiTheme.colors.backgroundBasePlain,
            boxShadow: `0 0 0 ${euiTheme.size.xs} ${euiTheme.colors.backgroundBasePlain}`,
          },
        }}
      >
        <unifiedSearch.ui.SearchBar
          appName={DIGITAL_EXPERIENCE_FEATURE_ID}
          displayStyle="inPage"
          iconType="magnify"
          placeholder={placeholder}
          indexPatterns={dataViewState.dataView ? [dataViewState.dataView] : undefined}
          query={query}
          showQueryInput
          showQueryMenu={false}
          showFilterBar={false}
          showDatePicker={false}
          showSubmitButton={false}
          disableQueryLanguageSwitcher
          onQuerySubmit={onQuerySubmit}
          dataTestSubj="digitalExperienceOverviewSearchBar"
        />
        {kueryError && (
          <EuiFormErrorText data-test-subj="digitalExperienceOverviewKueryError">
            {kueryError}
          </EuiFormErrorText>
        )}
      </div>
    </div>
  );
}
