/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export enum VisorMode {
  KQL = 'kql',
  NaturalLanguage = 'nl',
}
import { useEffect, useState } from 'react';
import type { HttpStart } from '@kbn/core/public';
import type { DataView } from '@kbn/data-views-plugin/common';
import type { DataViewsPublicPluginStart } from '@kbn/data-views-plugin/public';
import { EsqlSource, registerEsqlSourceInDataViewsCache } from '@kbn/data-source';
import { getSourceCommandQueryFromESQLQuery } from '@kbn/esql-utils';
import { getEffectiveProjectRouting } from '../hooks/use_effective_project_routing';

interface UseKqlDataViewParams {
  query: string;
  isVisible: boolean;
  isKqlFocused: boolean;
  http: HttpStart;
  dataViews: DataViewsPublicPluginStart;
  pickerProjectRouting: string | undefined;
}

/**
 * The fields of the source of the ES|QL query, for the KQL suggestions. They are only looked up
 * while the KQL input is focused, never while the ES|QL query is typed, and are kept after blur
 * for as long as the query reads from the same source.
 */
export const useKqlDataView = ({
  query,
  isVisible,
  isKqlFocused,
  http,
  dataViews,
  pickerProjectRouting,
}: UseKqlDataViewParams): DataView | undefined => {
  const [loaded, setLoaded] = useState<{ sourceQuery: string; dataView: DataView }>();

  useEffect(() => {
    if (!isVisible) {
      setLoaded(undefined);
      return;
    }
    if (!isKqlFocused) {
      return;
    }
    const sourceQuery = getSourceCommandQueryFromESQLQuery(query);
    if (!sourceQuery) {
      setLoaded(undefined);
      return;
    }
    // Fields loaded for another source are stale.
    setLoaded((current) => (current?.sourceQuery === sourceQuery ? current : undefined));
    let cancelled = false;
    // Only the fields are needed, as before: skip the time field request.
    EsqlSource.create({
      query: sourceQuery,
      http,
      projectRouting: getEffectiveProjectRouting(query, pickerProjectRouting),
      resolveTimeField: false,
    })
      .then((source) => registerEsqlSourceInDataViewsCache(dataViews, source, http))
      .then(
        (dataView) => !cancelled && setLoaded({ sourceQuery, dataView }),
        () => !cancelled && setLoaded(undefined)
      );
    return () => {
      cancelled = true;
    };
  }, [isVisible, isKqlFocused, query, pickerProjectRouting, dataViews, http]);

  return loaded?.dataView;
};
