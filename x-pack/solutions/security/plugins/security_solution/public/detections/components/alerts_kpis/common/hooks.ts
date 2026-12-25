/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useMemo } from 'react';
import { useSelector } from 'react-redux-v7';
import { useLocation } from 'react-router-dom';
import type { EuiComboBoxOptionOption } from '@elastic/eui';
import type { IFieldSubTypeNested } from '@kbn/es-query';
import type { FieldSpec } from '@kbn/data-plugin/common';

import { i18n } from '@kbn/i18n';
import { useAppToasts } from '../../../../common/hooks/use_app_toasts';
import type { GlobalTimeArgs } from '../../../../common/containers/use_global_time';
import { getScopeFromPath } from '../../../../data_view_manager/utils/paths';
import { getAllFieldsByName } from '../../../../common/containers/source';
import { isLensSupportedType } from '../../../../common/utils/lens';
import { useBrowserFields } from '../../../../data_view_manager/hooks/use_browser_fields';
import type { UseDataViewReturnValue } from '../../../../data_view_manager/hooks/use_data_view';
import { useDataView } from '../../../../data_view_manager/hooks/use_data_view';
import { useDataViewManagerStatus } from '../../../../data_view_manager/hooks/use_data_view_manager_status';
import { scopedDataViewSelector } from '../../../../data_view_manager/redux/selectors';

export interface UseInspectButtonParams extends Pick<GlobalTimeArgs, 'setQuery' | 'deleteQuery'> {
  response: string;
  request: string;
  refetch: (() => void) | null;
  uniqueQueryId: string;
  loading: boolean;
  searchSessionId?: string;
}

/**
 * * Add query to inspect button utility.
 * * Delete query from inspect button utility when component unmounts
 */
export const useInspectButton = ({
  setQuery,
  response,
  request,
  refetch,
  uniqueQueryId,
  deleteQuery,
  loading,
  searchSessionId,
}: UseInspectButtonParams) => {
  useEffect(() => {
    if (refetch != null && setQuery != null) {
      setQuery({
        id: uniqueQueryId,
        inspect: {
          dsl: [request],
          response: [response],
        },
        loading,
        refetch,
        searchSessionId,
      });
    }

    return () => {
      if (deleteQuery) {
        deleteQuery({ id: uniqueQueryId });
      }
    };
  }, [setQuery, loading, response, request, refetch, uniqueQueryId, deleteQuery, searchSessionId]);
};

export function isDataViewFieldSubtypeNested(field: Partial<FieldSpec>) {
  const subTypeNested = field?.subType as IFieldSubTypeNested;
  return !!subTypeNested?.nested?.path;
}

export interface GetAggregatableFields {
  [fieldName: string]: Partial<FieldSpec>;
}

export function getAggregatableFields(
  fields: GetAggregatableFields,
  useLensCompatibleFields?: boolean
): Array<EuiComboBoxOptionOption<string>> {
  const result = [];
  for (const [key, field] of Object.entries(fields)) {
    if (useLensCompatibleFields) {
      if (
        !!field.aggregatable &&
        isLensSupportedType(field.type) &&
        !isDataViewFieldSubtypeNested(field)
      ) {
        result.push({ label: key, value: key });
      }
    } else {
      if (field.aggregatable === true) {
        result.push({ label: key, value: key });
      }
    }
  }
  return result;
}

/** Returns the data view of the page the KPI panel is rendered on, and its load status. */
export const usePageDataView = (): UseDataViewReturnValue => {
  const { pathname } = useLocation();
  const scope = getScopeFromPath(pathname);
  const pageDataView = useDataView(scope);
  const selectScopedDataView = useMemo(() => scopedDataViewSelector(scope), [scope]);
  const { status: selectionStatus } = useSelector(selectScopedDataView);
  const sharedStatus = useDataViewManagerStatus();
  // `useDataView` only loads a data view once one is selected, so it stays `pristine` when the selection itself fails.
  const hasSelectionFailed = selectionStatus === 'error' || sharedStatus === 'error';

  return useMemo(
    () => (hasSelectionFailed ? { ...pageDataView, status: 'error' } : pageDataView),
    [hasSelectionFailed, pageDataView]
  );
};

export const useStackByFields = (useLensCompatibleFields?: boolean) => {
  const { addError } = useAppToasts();
  const { dataView } = usePageDataView();
  const browserFields = useBrowserFields(dataView);

  return useCallback(() => {
    try {
      return getAggregatableFields(getAllFieldsByName(browserFields), useLensCompatibleFields);
    } catch (err) {
      addError(err, {
        title: i18n.translate('xpack.securitySolution.useStackByFields.error.title', {
          defaultMessage: 'Error fetching fields',
        }),
        toastMessage: i18n.translate('xpack.securitySolution.useStackByFields.error.toastMessage', {
          defaultMessage: 'This error indicates an exceedingly large number of fields in an index',
        }),
      });
      return [];
    }
  }, [addError, browserFields, useLensCompatibleFields]);
};
