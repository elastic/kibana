/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useMemo } from 'react';
import useAsync from 'react-use/lib/useAsync';
import type { FilterableSource } from '@kbn/data-source';
import type { DataView } from '@kbn/data-views-plugin/common';
import { coreServices } from '../../../services/kibana_services';
import type { DataControlSourceState } from '../../utils/control_source';
import { isSameControlSource, resolveControlSource } from '../../utils/control_source';

interface ControlSource {
  source?: FilterableSource;
  /** The data view of a field control, which its field picker lists the fields of */
  fieldPickerDataView?: DataView;
  loading: boolean;
  error?: Error;
}

/** The source of the control being edited, resolved only when `enabled`. */
export const useControlSource = ({
  state: { values_source: valuesSource, data_view_id: dataViewId, esql_query: esqlQuery },
  enabled,
  parentApi,
}: {
  state: DataControlSourceState;
  enabled: boolean;
  parentApi?: unknown;
}): ControlSource => {
  const sourceState = useMemo(
    (): DataControlSourceState | undefined =>
      enabled
        ? { values_source: valuesSource, data_view_id: dataViewId, esql_query: esqlQuery }
        : undefined,
    [enabled, valuesSource, dataViewId, esqlQuery]
  );

  const {
    loading,
    value: resolved,
    error,
  } = useAsync(async () => {
    if (!sourceState) return;
    const controlSource = await resolveControlSource(sourceState, { parentApi });
    return {
      sourceState,
      source: await controlSource.toFilterableSource(coreServices.http),
      fieldPickerDataView:
        controlSource.kind === 'index-pattern' ? controlSource.getDataView() : undefined,
    };
  }, [sourceState]);

  // the source of the previous state is still returned for one render after it changes
  if (!resolved || !sourceState || !isSameControlSource(resolved.sourceState, sourceState)) {
    return { loading, error };
  }
  const { source, fieldPickerDataView } = resolved;
  return { source, fieldPickerDataView, loading, error };
};
