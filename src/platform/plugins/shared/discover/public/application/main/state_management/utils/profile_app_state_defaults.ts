/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DataView } from '@kbn/data-views-plugin/common';
import type { DataSource } from '@kbn/data-source';
import { resolveBreakdownField } from '@kbn/unified-histogram';
import type { DefaultAppStateExtension } from '../../../../context_awareness/types';
import {
  type DiscoverAppState,
  PROFILE_APP_STATE_DEFAULT_FIELDS,
  type ProfileAppStateDefaultField,
  type ProfileAppStateDefaultFields,
  type TabState,
} from '../redux';
import type { ScopedProfilesManager } from '../../../../context_awareness';
import { getMergedAccessor } from '../../../../context_awareness';
import { getResolvedProfileColumns } from '../../../../context_awareness/utils/get_resolved_profile_columns';

export const getProfileAppStateDefaults = ({
  scopedProfilesManager,
  profileAppStateDefaults,
  dataSource,
  initialBreakdownField,
}: {
  scopedProfilesManager: ScopedProfilesManager;
  profileAppStateDefaults: TabState['profileAppStateDefaults'];
  dataSource: DataSource;
  initialBreakdownField?: string;
}) => {
  const defaultState = getDefaultState(scopedProfilesManager, dataSource);
  const preFetchBreakdownField = getDefaultBreakdownField(defaultState, dataSource);

  return {
    /**
     * Returns state that should be updated before data fetching occurs,
     * for example state used as part of the data fetching process
     * @returns The state to reset to before fetching data
     */
    getPreFetchState: () => {
      const stateUpdate: DiscoverAppState = {};

      if (
        shouldResetProfileAppStateDefaultField(profileAppStateDefaults, 'breakdownField') &&
        preFetchBreakdownField !== undefined
      ) {
        stateUpdate.breakdownField = preFetchBreakdownField;
      }

      if (
        shouldResetProfileAppStateDefaultField(profileAppStateDefaults, 'hideChart') &&
        defaultState.hideChart !== undefined
      ) {
        stateUpdate.hideChart = defaultState.hideChart;
      }

      if (
        shouldResetProfileAppStateDefaultField(profileAppStateDefaults, 'hideTable') &&
        defaultState.hideTable !== undefined
      ) {
        stateUpdate.hideTable = defaultState.hideTable;
      }

      if (
        shouldResetProfileAppStateDefaultField(profileAppStateDefaults, 'hideSidebar') &&
        defaultState.hideSidebar !== undefined
      ) {
        stateUpdate.hideSidebar = defaultState.hideSidebar;
      }

      return Object.keys(stateUpdate).length ? stateUpdate : undefined;
    },

    /**
     * Returns state that should be updated after data fetching occurs,
     * for example state used to modify the UI after receiving data
     * @returns The state to reset to after fetching data
     */
    getPostFetchState: ({
      defaultColumns,
      dataSource: postFetchDataSource = dataSource,
      currentBreakdownField,
    }: {
      defaultColumns: string[];
      dataSource?: DataSource;
      currentBreakdownField?: string;
    }) => {
      const stateUpdate: DiscoverAppState = {};

      if (
        shouldResetProfileAppStateDefaultField(profileAppStateDefaults, 'breakdownField') &&
        currentBreakdownField === (preFetchBreakdownField ?? initialBreakdownField)
      ) {
        const postFetchDefaultState = getDefaultState(scopedProfilesManager, postFetchDataSource);
        const postFetchBreakdownField = getDefaultBreakdownField(
          postFetchDefaultState,
          postFetchDataSource
        );
        if (
          postFetchBreakdownField !== currentBreakdownField &&
          (postFetchBreakdownField !== undefined || preFetchBreakdownField !== undefined)
        ) {
          stateUpdate.breakdownField = postFetchBreakdownField;
        }
      }

      if (shouldResetProfileAppStateDefaultField(profileAppStateDefaults, 'columns')) {
        const { columns, grid } = getResolvedProfileColumns({
          profileColumns: defaultState.columns,
          fallbackColumns: defaultState.columns === undefined ? [] : defaultColumns,
          dataSource: postFetchDataSource,
        });

        if (columns.length) {
          stateUpdate.grid = grid;
          stateUpdate.columns = columns;
        }
      }

      if (
        shouldResetProfileAppStateDefaultField(profileAppStateDefaults, 'rowHeight') &&
        defaultState.rowHeight !== undefined
      ) {
        stateUpdate.rowHeight = defaultState.rowHeight;
      }

      return Object.keys(stateUpdate).length ? stateUpdate : undefined;
    },
  };
};

const getDefaultBreakdownField = (
  defaultState: DefaultAppStateExtension,
  dataSource: DataSource
): string | undefined => {
  const candidates = [defaultState.breakdownField, ...(defaultState.breakdownFieldFallbacks ?? [])];

  return candidates.find((field) => {
    if (!field) {
      return false;
    }

    // Before the first ES|QL result, only the source's known columns are available.
    if (dataSource.kind === 'esql' && !dataSource.resultColumns.length) {
      return Boolean(dataSource.getColumn(field));
    }

    return Boolean(
      resolveBreakdownField({
        breakdownField: field,
        dataSource,
        columns: dataSource.kind === 'esql' ? dataSource.resultColumns : undefined,
      })
    );
  });
};

export const getFieldsToReset = (
  shouldResetByField: Record<ProfileAppStateDefaultField, boolean>
): ProfileAppStateDefaultFields => {
  const fields = PROFILE_APP_STATE_DEFAULT_FIELDS.filter((field) => shouldResetByField[field]);

  if (fields.length === 0) {
    return 'none';
  }

  if (fields.length === PROFILE_APP_STATE_DEFAULT_FIELDS.length) {
    return 'all';
  }

  const [firstField, ...restFields] = fields;

  return [firstField, ...restFields];
};

const getDefaultState = (scopedProfilesManager: ScopedProfilesManager, dataSource: DataSource) => {
  const getDefaultAppState = getMergedAccessor(
    scopedProfilesManager.getProfiles(),
    'getDefaultAppState',
    () => ({})
  );

  return getDefaultAppState({ dataView: toProfileDataView(dataSource) });
};

export const shouldResetProfileAppStateDefaultField = (
  profileAppStateDefaults: TabState['profileAppStateDefaults'],
  field: ProfileAppStateDefaultField
) =>
  profileAppStateDefaults.fieldsToReset === 'all' ||
  (profileAppStateDefaults.fieldsToReset !== 'none' &&
    profileAppStateDefaults.fieldsToReset.includes(field));

/**
 * `getDefaultAppState` still takes a DataView. DataViewSource already wraps one;
 * EsqlSource only needs time-field identity for current profile accessors.
 */
const toProfileDataView = (dataSource: DataSource): DataView => {
  if (dataSource.kind === 'index-pattern') {
    return dataSource.getDataView();
  }

  return {
    isTimeBased: () => dataSource.isTimeBased(),
    timeFieldName: dataSource.timeFieldName,
    getIndexPattern: () => dataSource.title,
  } as DataView;
};
