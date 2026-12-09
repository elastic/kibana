/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { Suspense, lazy, useMemo } from 'react';
import { css } from '@emotion/react';
import { EuiFlexGroup, EuiFlexItem, EuiSkeletonText, euiFullHeight } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { DataView } from '@kbn/data-views-plugin/public';
import { isCombinedFilter, isOfQueryType, type Filter, type Query } from '@kbn/es-query';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { omit } from 'lodash';
import { VEGA_MAX_FILTERS, VEGA_MAX_SPEC_LENGTH } from '@kbn/vega-constants';
import { specFromEditor } from '@kbn/vega-utils';
import type { VegaByValueState } from '../../server';
import type { VegaPluginStartDependencies } from '../plugin';
import { getData } from '../services';

/** Makes an `EuiFlyoutBody` fill the flyout so the spec editor can take the remaining height. */
export const vegaEditorFlyoutBodyCss = css`
  ${euiFullHeight()}
  .euiFlyoutBody__overflow {
    ${euiFullHeight()}
    min-height: 0;
  }

  .euiFlyoutBody__overflowContent {
    ${euiFullHeight()}
    min-height: 0;
  }
`;

const VegaSpecEditor = lazy(() =>
  import('./vega_vis_editor').then((module) => ({ default: module.VegaSpecEditor }))
);

const omitDataViewId = (filters: Filter[], dataViewId: string | undefined): Filter[] =>
  filters.map((filter) =>
    dataViewId !== undefined && filter.meta.index === dataViewId
      ? { ...filter, meta: omit(filter.meta, 'index') }
      : filter
  );

const bindDataViewId = (filter: Filter, dataViewId: string): Filter => ({
  ...filter,
  meta: {
    ...filter.meta,
    ...(filter.meta.index === undefined && { index: dataViewId }),
    ...(isCombinedFilter(filter) && {
      params: filter.meta.params.map((child) => bindDataViewId(child, dataViewId)),
    }),
  },
});

type VegaSpecFormat = VegaByValueState['spec']['format'];

/** A limit of what a panel or library item can store, which the editor content exceeds. */
export type VegaExceededLimit = 'specLength' | 'filterCount';

const exceededLimitCallouts: Record<VegaExceededLimit, { title: string; testSubj: string }> = {
  specLength: {
    title: i18n.translate('visTypeVega.editor.specTooLongMessage', {
      defaultMessage:
        'A Vega visualization can have an HJSON spec of at most {max, number} characters. Shorten it to save.',
      values: { max: VEGA_MAX_SPEC_LENGTH },
    }),
    testSubj: 'vegaEditorSpecTooLongCallout',
  },
  filterCount: {
    title: i18n.translate('visTypeVega.editor.tooManyFiltersMessage', {
      defaultMessage: 'A Vega visualization can have at most {max} filters. Remove some to save.',
      values: { max: VEGA_MAX_FILTERS },
    }),
    testSubj: 'vegaEditorTooManyFiltersCallout',
  },
};

/**
 * Returns the limits the editor content exceeds: an HJSON spec longer than a panel or library item
 * can store (a JSON spec isn't limited), or more filters. Saving is blocked while any is exceeded.
 */
export const getExceededLimits = ({
  spec,
  format,
  filters,
}: {
  spec: string;
  format: VegaSpecFormat;
  filters?: unknown[];
}): VegaExceededLimit[] => {
  const exceeded: VegaExceededLimit[] = [];
  // Only a long spec is parsed, to tell whether it is saved as HJSON.
  if (spec.length > VEGA_MAX_SPEC_LENGTH && specFromEditor(spec, format).format === 'hjson') {
    exceeded.push('specLength');
  }
  if ((filters?.length ?? 0) > VEGA_MAX_FILTERS) {
    exceeded.push('filterCount');
  }
  return exceeded;
};

/** The memoized limits the editor content exceeds, see `getExceededLimits`. */
export const useExceededLimits = (
  spec: string,
  format: VegaSpecFormat,
  filters?: unknown[]
): VegaExceededLimit[] =>
  useMemo(() => getExceededLimits({ spec, format, filters }), [spec, format, filters]);

interface VegaEditorBodyProps {
  SearchBar: VegaPluginStartDependencies['unifiedSearch']['ui']['SearchBar'];
  /** The data views the spec names, which the search bar suggests fields from. */
  specDataViews?: DataView[];
  /** Used instead when the spec names no data views, like Visualize's search bar. */
  defaultDataView?: DataView;
  query?: Query;
  filters?: Filter[];
  /** Called with `undefined` when the query is cleared. */
  onQueryChange: (query: Query | undefined) => void;
  /** Called with `undefined` when the last filter is removed. */
  onFiltersChange: (filters: Filter[] | undefined) => void;
  /** The text in the spec editor. */
  spec: string;
  initialFormat: VegaByValueState['spec']['format'];
  onSpecChange: (spec: string) => void;
  onFormatChange: (format: VegaByValueState['spec']['format']) => void;
  /** The limits the content exceeds, each shown in a callout. */
  exceededLimits: VegaExceededLimit[];
}

/** The query bar and spec editor shared by the dashboard panel and library item editors. */
export const VegaEditorBody = ({
  SearchBar,
  specDataViews,
  defaultDataView,
  query,
  filters,
  onQueryChange,
  onFiltersChange,
  spec,
  initialFormat,
  onSpecChange,
  onFormatChange,
  exceededLimits,
}: VegaEditorBodyProps) => {
  const dataViews = specDataViews?.length
    ? specDataViews
    : defaultDataView
      ? [defaultDataView]
      : [];
  // Filters on the only ad-hoc data view are stored without its id, because the id isn't a
  // saved object and a reference to it fails import. The search bar gets the id back, because the
  // filter editor opens an empty filter when it can't match one.
  const adHocDataViews = dataViews.filter((dataView) => !dataView.isPersisted());
  const implicitDataViewId = adHocDataViews.length === 1 ? adHocDataViews[0].id : undefined;
  const searchBarFilters = useMemo(
    () =>
      (filters ?? []).map((filter) =>
        implicitDataViewId ? bindDataViewId(filter, implicitDataViewId) : filter
      ),
    [implicitDataViewId, filters]
  );

  return (
    <EuiFlexGroup css={{ height: '100%' }} direction="column" gutterSize="m">
      <EuiFlexItem grow={false}>
        <SearchBar
          appName="vegaEditorFlyout"
          query={isOfQueryType(query) ? query : getData().query.queryString.getDefaultQuery()}
          filters={searchBarFilters}
          indexPatterns={dataViews}
          showQueryInput
          showFilterBar
          // Pinned filters live in global state, which panel filters are not persisted to.
          hiddenFilterPanelOptions={['pinFilter']}
          showDatePicker={false}
          showSubmitButton
          showSavedQueryControls={false}
          isAutoRefreshDisabled
          useDefaultBehaviors={false}
          disableSubscribingToGlobalDataServices
          onQuerySubmit={({ query: next }) => {
            const submitted = next && isOfQueryType(next) ? next : undefined;
            if (
              !submitted ||
              typeof submitted.query !== 'string' ||
              submitted.query.trim() === ''
            ) {
              onQueryChange(undefined);
              return;
            }
            onQueryChange({ language: submitted.language, query: submitted.query });
          }}
          onFiltersUpdated={(next) => {
            onFiltersChange(next.length > 0 ? omitDataViewId(next, implicitDataViewId) : undefined);
          }}
          displayStyle="inPage"
          dataTestSubj="editorFlyoutSearchBar"
        />
      </EuiFlexItem>
      {exceededLimits.map((limit) => (
        <EuiFlexItem grow={false} key={limit}>
          <KbnDangerCallout
            announceOnMount
            size="s"
            title={exceededLimitCallouts[limit].title}
            data-test-subj={exceededLimitCallouts[limit].testSubj}
          />
        </EuiFlexItem>
      ))}
      <EuiFlexItem css={{ minHeight: 0 }}>
        <Suspense
          fallback={
            <EuiSkeletonText
              lines={3}
              data-test-subj="vegaEditorFlyoutLoading"
              aria-label={i18n.translate('visTypeVega.dashboard.editorLoadingAriaLabel', {
                defaultMessage: 'Loading Vega editor',
              })}
            />
          }
        >
          <VegaSpecEditor
            editorValue={spec}
            initialFormat={initialFormat}
            onChange={onSpecChange}
            onFormatChange={onFormatChange}
            actionsPlacement="toolbar"
          />
        </Suspense>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};
