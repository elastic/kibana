/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  TableId,
  tableDefaults,
  dataTableSelectors,
  dataTableActions,
} from '@kbn/securitysolution-data-table';
import { useCallback, useMemo } from 'react';
import { useDispatch } from 'react-redux-v7';
import { useLocation } from 'react-router-dom';
import { useShallowEqualSelector } from './use_selector';
import { URL_PARAM_KEY } from './constants';
import {
  getObjectFromQueryString,
  useReplaceUrlParams,
} from '../utils/global_query_string/helpers';

const { updateShowBuildingBlockAlertsFilter, updateShowThreatIndicatorAlertsFilter } =
  dataTableActions;

export type UseDataTableFilters = (tableId: TableId) => {
  showBuildingBlockAlerts: boolean;
  setShowBuildingBlockAlerts: (value: boolean) => void;
  showOnlyThreatIndicatorAlerts: boolean;
  setShowOnlyThreatIndicatorAlerts: (value: boolean) => void;
};

export const useDataTableFilters: UseDataTableFilters = (tableId: TableId) => {
  const dispatch = useDispatch();

  const getTable = useMemo(() => dataTableSelectors.getTableByIdSelector(), []);

  const { search } = useLocation();
  const replaceUrlParams = useReplaceUrlParams();
  // A link to alerts that may be building blocks shows them while its param is in the URL. The URL
  // is the only state: nothing is saved, so the user's own setting returns once the param is gone.
  const isShownByUrl =
    tableId === TableId.alertsOnAlertsPage &&
    getObjectFromQueryString(URL_PARAM_KEY.showBuildingBlockAlerts, search) === true;

  const { showOnlyThreatIndicatorAlerts, showBuildingBlockAlerts: savedShowBuildingBlockAlerts } =
    useShallowEqualSelector(
      (state) =>
        (getTable(state, tableId) ?? tableDefaults).additionalFilters ??
        tableDefaults.additionalFilters
    );

  const setShowBuildingBlockAlerts = useCallback(
    (value: boolean) => {
      dispatch(
        updateShowBuildingBlockAlertsFilter({
          id: tableId,
          showBuildingBlockAlerts: value,
        })
      );
      // The user's choice replaces the link's.
      if (isShownByUrl) {
        replaceUrlParams({ [URL_PARAM_KEY.showBuildingBlockAlerts]: null });
      }
    },
    [dispatch, tableId, isShownByUrl, replaceUrlParams]
  );

  const setShowOnlyThreatIndicatorAlerts = useCallback(
    (value: boolean) => {
      dispatch(
        updateShowThreatIndicatorAlertsFilter({
          id: tableId,
          showOnlyThreatIndicatorAlerts: value,
        })
      );
    },
    [dispatch, tableId]
  );

  return {
    showBuildingBlockAlerts: savedShowBuildingBlockAlerts || isShownByUrl,
    setShowBuildingBlockAlerts,
    showOnlyThreatIndicatorAlerts,
    setShowOnlyThreatIndicatorAlerts,
  };
};
