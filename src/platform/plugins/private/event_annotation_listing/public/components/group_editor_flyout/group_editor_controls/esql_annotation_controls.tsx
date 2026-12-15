/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { EuiButton, EuiFormRow, EuiSpacer, EuiTextArea } from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import type { EsqlEventAnnotationConfig } from '@kbn/event-annotation-common';
import { ConfigPanelEsqlAnnotation } from '@kbn/event-annotation-components';
import { getESQLQueryColumns, getESQLTimeField } from '@kbn/esql-utils';
import type { DatatableColumn } from '@kbn/expressions-plugin/common';
import type { QueryInputServices } from '@kbn/visualization-ui-components';

/** Columns do not depend on the time range, but TBUCKET queries need one to run. */
const COLUMNS_TIME_RANGE = { from: 'now-15m', to: 'now' };

interface Props {
  annotation: EsqlEventAnnotationConfig;
  onChange: (annotation: EsqlEventAnnotationConfig) => void;
  /** Reports the result columns of the saved query; `undefined` until they are known. */
  onColumnsChange: (columns: DatatableColumn[] | undefined) => void;
  services: Pick<QueryInputServices, 'http' | 'data'>;
}

/**
 * Edits an ES|QL annotation of a library group: the query, then its time, end and text columns.
 * A plain text area keeps the library page free of the ES|QL editor plugin.
 */
export const EsqlAnnotationControls = ({
  annotation,
  onChange,
  onColumnsChange,
  services: { http, data },
}: Props) => {
  const savedQuery = annotation.query.esql;
  const [draft, setDraft] = useState(savedQuery);
  const [columns, setColumns] = useState<DatatableColumn[] | undefined>(
    savedQuery.trim() ? undefined : []
  );
  const [error, setError] = useState<string>();
  const [isLoading, setIsLoading] = useState(false);
  const requestRef = useRef<AbortController>();

  useEffect(() => setDraft(savedQuery), [savedQuery]);
  useEffect(() => onColumnsChange(columns), [columns, onColumnsChange]);

  const fetchColumns = useCallback(
    async (esql: string, signal: AbortSignal) => {
      // The time field is resolved first: TBUCKET queries fail to run without a time filter on it
      const timeField = await getESQLTimeField({ query: esql, http });
      const queryColumns = await getESQLQueryColumns({
        esqlQuery: esql,
        search: data.search.search,
        signal,
        timeRange: COLUMNS_TIME_RANGE,
        includeColumnMetadata: true,
      });
      return { columns: queryColumns, timeField };
    },
    [data.search.search, http]
  );

  const runQuery = useCallback(
    async (esql: string, { save }: { save: boolean }) => {
      if (!esql.trim()) return;
      requestRef.current?.abort();
      const controller = new AbortController();
      requestRef.current = controller;
      setIsLoading(true);
      setError(undefined);
      try {
        const result = await fetchColumns(esql, controller.signal);
        if (controller.signal.aborted) return;
        setColumns(result.columns);
        if (save) {
          onChange({ ...annotation, query: { esql }, timeField: result.timeField });
        }
      } catch (fetchError) {
        if (controller.signal.aborted) return;
        setColumns([]);
        setError(fetchError instanceof Error ? fetchError.message : String(fetchError));
      } finally {
        if (requestRef.current === controller) setIsLoading(false);
      }
    },
    [annotation, fetchColumns, onChange]
  );

  // Load the columns of the saved query, so its bound columns show as valid. Read through a ref so
  // it runs when the saved query changes, not on every annotation edit.
  const runQueryRef = useRef(runQuery);
  runQueryRef.current = runQuery;
  useEffect(() => {
    void runQueryRef.current(savedQuery, { save: false });
  }, [savedQuery]);

  useEffect(() => () => requestRef.current?.abort(), []);

  return (
    <ConfigPanelEsqlAnnotation
      annotation={annotation}
      columns={columns ?? []}
      isLoadingColumns={columns === undefined}
      onChange={onChange}
      queryEditor={
        <EuiFormRow
          fullWidth
          label={i18n.translate('eventAnnotationListing.esqlAnnotation.queryLabel', {
            defaultMessage: 'ES|QL query',
          })}
          isInvalid={Boolean(error)}
          error={error}
        >
          <>
            <EuiTextArea
              fullWidth
              compressed
              rows={5}
              value={draft}
              onChange={({ target: { value } }) => setDraft(value)}
              isInvalid={Boolean(error)}
              data-test-subj="annotationGroupEsqlQuery"
              css={css`
                font-family: monospace;
              `}
            />
            <EuiSpacer size="s" />
            <EuiButton
              size="s"
              onClick={() => runQuery(draft, { save: true })}
              isLoading={isLoading}
              isDisabled={!draft.trim()}
              data-test-subj="annotationGroupEsqlQueryRun"
            >
              {i18n.translate('eventAnnotationListing.esqlAnnotation.runQuery', {
                defaultMessage: 'Run query',
              })}
            </EuiButton>
          </>
        </EuiFormRow>
      }
    />
  );
};
