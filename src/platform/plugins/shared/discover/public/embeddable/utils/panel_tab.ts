/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isEqual, isUndefined, omitBy, pick } from 'lodash';
import { AS_CODE_DATA_VIEW_REFERENCE_TYPE } from '@kbn/as-code-data-views-schema';
import {
  discoverSessionApiEmbeddableByReferenceConfigSchema,
  discoverSessionApiEmbeddableByValueConfigSchema,
  type DiscoverSessionApiEmbeddableOverrides,
  type DiscoverSessionApiEmbeddableTab,
} from '@kbn/as-code-discover-schema';
import { fromStoredDataView } from '@kbn/as-code-data-views-transforms';
import { fromStoredFilters } from '@kbn/as-code-filters-transforms';
import type { SerializedSearchSourceFields } from '@kbn/data-plugin/common';
import type { DataView } from '@kbn/data-views-plugin/common';
import { DiscoverTabType } from '@kbn/discover-session-constants';
import type { Filter, Query } from '@kbn/es-query';
import {
  areComparatorsEqual,
  diffComparators,
  type StateComparators,
} from '@kbn/presentation-publishing';
import type { DiscoverSessionInternalData } from '../../../server/api/internal_schema';
import { fromStoredTableSettings } from '../../../common/embeddable/tab_mapping';
import type { EsqlTab } from '../../../common/embeddable/types';
import {
  getInlineDataView,
  restoreInlineDataViewId,
} from '../../../common/session/inline_data_view';
import {
  fromStoredQueryField,
  toStoredSearchSource,
  toStoredTableSettings,
  toStoredTableState,
  type StoredTableSettings,
} from '../../../common/session/search_and_table_mapping';
import { omitInlineDataViewIdFromFilters } from '../../../common/session/session_tab_mapping';
import { toStoredTabTypeState } from '../../../common/session/tab_type_state';
import { isDiscoverSessionEsqlTab } from '../../../common/session/type_guards';
import type { DiscoverSessionClientRequestTab } from '../../session/api_client';
import type {
  SearchEmbeddablePanelTab,
  SearchEmbeddableSessionTab,
  SearchEmbeddableTabInitState,
} from '../types';

type TableSettings = DiscoverSessionApiEmbeddableOverrides;

const TABLE_SETTING_KEYS = discoverSessionApiEmbeddableByReferenceConfigSchema.shape.overrides
  .unwrap()
  .keyof().options;

// Keys come from the overrides schema, so every table setting a panel can change is compared
const TABLE_SETTING_COMPARATORS = Object.fromEntries(
  TABLE_SETTING_KEYS.map((key) => [key, 'deepEquality'])
) as StateComparators<TableSettings>;

// Missing column order, column settings and sort show the same table as empty ones
const TABLE_SETTING_DEFAULTS: TableSettings = { column_order: [], column_settings: {}, sort: [] };

// Changed settings with their panel values, or the empty value of a setting cleared on the panel
const getChangedTableSettings = (tab: TableSettings, tableSettings: TableSettings) =>
  diffComparators(TABLE_SETTING_COMPARATORS, tab, tableSettings, TABLE_SETTING_DEFAULTS);

const [classicTabSchema, esqlTabSchema, metricsTabSchema] =
  discoverSessionApiEmbeddableByValueConfigSchema.shape.tabs.element.options;

// Keys come from the panel tab schemas, so session-only fields never reach a panel tab.
const CLASSIC_TAB_KEYS = classicTabSchema.keyof().options;
// ES|QL and Metrics only support sample_size on the panel.
const ESQL_TAB_KEYS = esqlTabSchema.omit({ sample_size: true }).keyof().options;
const METRICS_TAB_KEYS = metricsTabSchema.omit({ sample_size: true }).keyof().options;

const pickEsqlTabFields = (tab: EsqlTab) =>
  tab.type === DiscoverTabType.Metrics ? pick(tab, METRICS_TAB_KEYS) : pick(tab, ESQL_TAB_KEYS);

/** Reads a session tab returned by the HTTP API as a linked panel shows it. */
export const fromSessionApiTab = (
  sessionTab: DiscoverSessionInternalData['tabs'][number]
): SearchEmbeddableSessionTab & { tab: DiscoverSessionApiEmbeddableTab } => {
  const { id, label } = sessionTab;

  if (isDiscoverSessionEsqlTab(sessionTab)) {
    return { id, label, tab: pickEsqlTabFields(sessionTab) };
  }

  const tab = pick(sessionTab, CLASSIC_TAB_KEYS);

  if (tab.data_source.type === AS_CODE_DATA_VIEW_REFERENCE_TYPE) {
    return { id, label, tab };
  }

  // The panel keeps the inline Data View ID apart, so its tab stays in the public format
  const { id: inlineDataViewId, ...dataSource } = tab.data_source;

  return { id, label, tab: { ...tab, data_source: dataSource }, inlineDataViewId };
};

/** Gets the settings the panel needs to load this tab. */
export const toTabInitState = ({
  tab,
  inlineDataViewId,
}: SearchEmbeddablePanelTab): SearchEmbeddableTabInitState => {
  // With no tab to load, the panel shows a prompt.
  if (!tab) {
    return { serializedSearchSource: {} };
  }

  const tableState = toStoredTableState(tab);
  const serializedSearchSource = toStoredSearchSource(tab);
  const tabTypeState = toStoredTabTypeState(tab);

  return {
    ...tableState,
    serializedSearchSource: withInlineDataViewId(serializedSearchSource, inlineDataViewId),
    ...(tabTypeState !== undefined && { tabTypeState }),
  };
};

/** Copies changes from the grid back to the tab. */
export const withTableSettings = (
  tab: DiscoverSessionApiEmbeddableTab,
  changes: StoredTableSettings
): DiscoverSessionApiEmbeddableTab => {
  const currentGridSettings = toStoredTableSettings(tab);
  // An explicit undefined clears a setting.
  const nextGridSettings = { ...currentGridSettings, ...changes };
  const nextTabSettings = fromStoredTableSettings(nextGridSettings);

  return applyTableSettings(tab, nextTabSettings);
};

/** Sets or clears the query on a Classic tab. */
export const withQuery = (
  panelTab: SearchEmbeddablePanelTab,
  query: Query | undefined
): SearchEmbeddablePanelTab => {
  const { tab } = panelTab;

  if (!tab || isDiscoverSessionEsqlTab(tab)) {
    return panelTab;
  }

  const { query: previousQuery, ...tabWithoutQuery } = tab;
  const nextTab = { ...tabWithoutQuery, ...fromStoredQueryField(query) };

  return { ...panelTab, tab: nextTab };
};

/** Sets or clears the filters on a Classic tab. */
export const withFilters = (
  panelTab: SearchEmbeddablePanelTab,
  filters: Filter[] | undefined
): SearchEmbeddablePanelTab => {
  const { tab } = panelTab;

  if (!tab || isDiscoverSessionEsqlTab(tab)) {
    return panelTab;
  }

  const nextTab = { ...tab, filters: fromStoredFilters(filters) ?? [] };
  return { ...panelTab, tab: nextTab };
};

/** Changes the Data View on a Classic tab. */
export const withDataView = (
  panelTab: SearchEmbeddablePanelTab,
  dataView: DataView | undefined
): SearchEmbeddablePanelTab => {
  const { tab } = panelTab;

  if (!tab || !dataView || isDiscoverSessionEsqlTab(tab)) {
    return panelTab;
  }

  // Use the ID for a saved Data View and the spec for an ad hoc one, just like SearchSource.
  const index = dataView.isPersisted() ? dataView.id : dataView.toMinimalSpec();
  const nextTab = { ...tab, data_source: fromStoredDataView(index) };
  const inlineDataViewId = getInlineDataView({ index })?.id;

  return { tab: nextTab, inlineDataViewId };
};

const requirePanelTab = ({ tab, inlineDataViewId }: SearchEmbeddablePanelTab) => {
  if (!tab) {
    throw new Error('The selected tab of this panel no longer exists');
  }

  return { tab, inlineDataViewId };
};

/** Converts the panel tab to a session tab, restoring its inline Data View ID. */
export const toSessionApiTab = (
  panelTab: SearchEmbeddablePanelTab,
  { id, label }: Pick<DiscoverSessionClientRequestTab, 'id' | 'label'>
): DiscoverSessionClientRequestTab => {
  const { tab, inlineDataViewId } = requirePanelTab(panelTab);

  if (isDiscoverSessionEsqlTab(tab)) {
    return { id, label, ...pickEsqlTabFields(tab) };
  }

  return {
    id,
    label,
    ...tab,
    data_source: restoreInlineDataViewId(tab.data_source, inlineDataViewId),
  };
};

/** Converts a session tab to a by-value tab, dropping filter references to its inline Data View. */
export const toByValuePanelTab = (
  panelTab: SearchEmbeddablePanelTab
): DiscoverSessionApiEmbeddableTab => {
  const { tab, inlineDataViewId } = requirePanelTab(panelTab);

  return inlineDataViewId && !isDiscoverSessionEsqlTab(tab)
    ? { ...tab, filters: omitInlineDataViewIdFromFilters(tab.filters, inlineDataViewId) }
    : tab;
};

/** Applies a linked panel's overrides to its session tab, where empty column settings keep widths. */
export const applyTableSettingOverrides = <Tab extends TableSettings>(
  tab: Tab,
  overrides: TableSettings = {}
): Tab => {
  const { column_settings: columnSettings, ...otherOverrides } = overrides;

  return {
    ...tab,
    ...otherOverrides,
    ...(columnSettings &&
      Object.keys(columnSettings).length > 0 && { column_settings: columnSettings }),
  };
};

/** Returns the table settings that differ from the tab, without those cleared on the panel. */
export const getTableSettingsOverrides = (
  tab: TableSettings,
  tableSettings: TableSettings
): TableSettings =>
  // An override cannot store a cleared setting, so the tab keeps its own value
  getChangedTableSettings(tab, { ...tab, ...omitBy(tableSettings, isUndefined) });

/** Keeps panel settings that the new library session cannot store. */
export const getNewSessionOverrides = (tab: DiscoverSessionApiEmbeddableTab): TableSettings =>
  isDiscoverSessionEsqlTab(tab) ? getTableSettingsOverrides(pickEsqlTabFields(tab), tab) : {};

/** Applies the panel's table settings to a tab, keeping the tab's value of each unchanged one. */
const applyTableSettings = (
  tab: DiscoverSessionApiEmbeddableTab,
  tableSettings: TableSettings
): DiscoverSessionApiEmbeddableTab => ({ ...tab, ...getChangedTableSettings(tab, tableSettings) });

/** Compares two sets of overrides by the table they show on top of the same tab. */
export const areTableSettingOverridesEqual = (
  tab: TableSettings,
  overrides: TableSettings = {},
  otherOverrides: TableSettings = {}
): boolean =>
  areComparatorsEqual(
    TABLE_SETTING_COMPARATORS,
    applyTableSettingOverrides(tab, overrides),
    applyTableSettingOverrides(tab, otherOverrides),
    TABLE_SETTING_DEFAULTS
  );

/** Compares two by-value tabs by the table they show, where empty and missing settings are equal. */
export const arePanelTabsEqual = (
  tab: DiscoverSessionApiEmbeddableTab,
  otherTab: DiscoverSessionApiEmbeddableTab
): boolean => isEqual(withTableSettingDefaults(tab), withTableSettingDefaults(otherTab));

const withTableSettingDefaults = (tab: DiscoverSessionApiEmbeddableTab) => ({
  ...TABLE_SETTING_DEFAULTS,
  ...omitBy(tab, isUndefined),
});

const withInlineDataViewId = (
  searchSource: SerializedSearchSourceFields,
  inlineDataViewId?: string
): SerializedSearchSourceFields => {
  const { index } = searchSource;

  return inlineDataViewId && index && typeof index === 'object'
    ? { ...searchSource, index: { ...index, id: inlineDataViewId } }
    : searchSource;
};
