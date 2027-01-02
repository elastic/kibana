/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useMemo, useState } from 'react';
import { getESQLQueryColumnsRaw } from '@kbn/esql-utils';
import { useMlKibana } from '../../../../../contexts/kibana';
import { extractSourceQuery } from './extract_source_query';
import { getEsqlTimeColumns, type EsqlTimeColumns } from './get_esql_time_columns';

const DEFAULT_TIME_FIELD = '@timestamp';
// wait for typing to pause before asking Elasticsearch for the query's columns
const COLUMNS_DEBOUNCE_MS = 500;

export interface TimeFieldOption {
  value: string;
  text: string;
}

const pickTimeField = (dateFields: string[], currentTimeField: string): string => {
  if (currentTimeField && dateFields.includes(currentTimeField)) {
    return currentTimeField;
  }
  if (dateFields.includes(DEFAULT_TIME_FIELD)) {
    return DEFAULT_TIME_FIELD;
  }
  return dateFields[0] ?? '';
};

const EMPTY_TIME_COLUMNS: EsqlTimeColumns = {
  timeFields: [],
  sourceDateFields: [],
  renamedTimeColumns: [],
};

/**
 * Lists the date columns the query returns that keep the name of a source date field, and keeps
 * the selected time field valid. While the query can't be run, e.g. part way through typing, the
 * last lists are kept.
 */
export const useEsqlTimeField = ({
  query,
  timeField,
  onTimeFieldChange,
  projectRouting,
}: {
  query: string;
  timeField: string;
  onTimeFieldChange: (timeField: string) => void;
  projectRouting?: string;
}): {
  timeFieldOptions: TimeFieldOption[];
  hasSourceQuery: boolean;
  isLoading: boolean;
  sourceDateFields: string[];
  renamedTimeColumns: string[];
} => {
  const {
    services: { data },
  } = useMlKibana();
  const sourceQuery = useMemo(() => extractSourceQuery(query), [query]);
  const hasSourceQuery = sourceQuery !== '';
  const trimmedQuery = query.trim();
  const [timeColumns, setTimeColumns] = useState<EsqlTimeColumns>(EMPTY_TIME_COLUMNS);
  // a query with a source is loading until its columns are first fetched
  const [isLoading, setIsLoading] = useState(hasSourceQuery);

  useEffect(() => {
    if (!hasSourceQuery) {
      setTimeColumns(EMPTY_TIME_COLUMNS);
      setIsLoading(false);
      return;
    }

    const abortController = new AbortController();
    setIsLoading(true);

    const timeout = setTimeout(async () => {
      try {
        // the source's columns show which output columns keep a source field's name
        const [outputColumns, sourceColumns] = await Promise.all(
          [trimmedQuery, sourceQuery].map((esqlQuery) =>
            getESQLQueryColumnsRaw({
              esqlQuery,
              search: data.search.search,
              signal: abortController.signal,
              projectRouting,
            })
          )
        );
        if (!abortController.signal.aborted) {
          setTimeColumns(getEsqlTimeColumns(outputColumns, sourceColumns));
        }
      } catch {
        // the query is invalid or incomplete, so keep the previous columns
      } finally {
        if (!abortController.signal.aborted) {
          setIsLoading(false);
        }
      }
    }, COLUMNS_DEBOUNCE_MS);

    return () => {
      clearTimeout(timeout);
      abortController.abort();
    };
  }, [hasSourceQuery, trimmedQuery, sourceQuery, data.search.search, projectRouting]);

  useEffect(() => {
    if (!hasSourceQuery || isLoading) {
      return;
    }
    const nextTimeField = pickTimeField(timeColumns.timeFields, timeField);
    if (nextTimeField !== timeField) {
      onTimeFieldChange(nextTimeField);
    }
  }, [hasSourceQuery, isLoading, timeColumns, timeField, onTimeFieldChange]);

  const timeFieldOptions = useMemo(
    () => timeColumns.timeFields.map((name) => ({ value: name, text: name })),
    [timeColumns]
  );

  return {
    timeFieldOptions,
    hasSourceQuery,
    isLoading,
    sourceDateFields: timeColumns.sourceDateFields,
    renamedTimeColumns: timeColumns.renamedTimeColumns,
  };
};
