/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import useLatest from 'react-use/lib/useLatest';
import type { EuiThemeColorModeStandard, EuiThemeComputed } from '@elastic/eui';
import type { AggregateQuery, Filter, Query, TimeRange, ProjectRouting } from '@kbn/es-query';
import type { ESQLControlVariable } from '@kbn/esql-types';
import type { RequestAdapter } from '@kbn/inspector-plugin/common';
import { stripMarkdownFences } from '@kbn/custom-content-common';
import { i18n } from '@kbn/i18n';
import { fetchEsqlDatasets } from './fetch_esql_datasets';
import { fillTemplateDatasets, hasLoadingStates, type TemplateDataset } from './fill_template';
import { sanitizeHtml, applyHtmlTheme } from './prepare_html';
import type { CustomContentRendererServices } from './types';
import { getLinkBasePath } from './internal_link';
import {
  createInteractionNonce,
  hasInteractionElements,
  scopeInteractionAttributes,
  type ResultColumn,
  type ResultColumns,
} from './interactions';

const RENDER_ERROR_MESSAGE = i18n.translate('xpack.customContent.renderError', {
  defaultMessage: 'Failed to render panel. Try refreshing or rephrasing the request.',
});

export interface UseCustomContentHtmlParams {
  services: CustomContentRendererServices;
  embeddableId: string;
  /** The panel's queries: the first is `rows` in the template, the others `queries[1]`, `queries[2]`, ... None for a static panel. */
  esqlQueries: readonly string[];
  timeRange: TimeRange | undefined;
  generationVersion: number;
  savedTemplate: string | undefined;
  colorMode: EuiThemeColorModeStandard;
  euiTheme: EuiThemeComputed;
  isApproximate: boolean;
  projectRouting: ProjectRouting | undefined;
  /** The dashboard's search session; previews outside a dashboard have none. */
  searchSessionId?: string;
  query: Query | AggregateQuery | undefined;
  filters: Filter[] | undefined;
  esqlVariables: ESQLControlVariable[] | undefined;
  /** False until the host has the filters and control values to fetch with; a panel with queries waits. */
  isFetchContextReady?: boolean;
  isInteractive: boolean;
  /** Whether the host acts on clicks inside the panel (it passes `onInteraction`). */
  hostListens?: boolean;
  /** Records the panel's ES|QL request for the Inspect action. */
  requestAdapter?: RequestAdapter;
  setApproximationApplied?: (approximationApplied: boolean | undefined) => void;
}

export interface UseCustomContentHtmlResult {
  html: string;
  /** The columns the panel's queries returned, for hosts that validate interactions. */
  columns: ResultColumns;
  /** What the template's interaction attributes were scoped with, to read clicks with. */
  interactionNonce: string;
  /** Whether the panel listens to clicks: the host acts on them and the template has an element that does. */
  listensToClicks: boolean;
  isLoading: boolean;
  error: string | undefined;
  noContent: boolean;
}

const NO_COLUMNS: ResultColumns = new Map();

const getResultColumns = (
  queries: readonly string[],
  datasets: readonly TemplateDataset[]
): ResultColumns => {
  const columns = new Map<string, ResultColumn[]>();
  datasets.forEach((dataset, index) => {
    for (const { name, type } of dataset.columns) {
      columns.set(name, [...(columns.get(name) ?? []), { query: queries[index], type }]);
    }
  });
  return columns;
};

/** Keeps the same array while its items are the same, for callers that build the list inline. */
const useStableList = (list: readonly string[]): readonly string[] => {
  const stable = useRef(list);
  const isSame =
    stable.current.length === list.length &&
    stable.current.every((item, index) => item === list[index]);
  if (!isSame) stable.current = list;
  return stable.current;
};

export function useCustomContentHtml({
  services,
  embeddableId,
  esqlQueries,
  timeRange,
  generationVersion,
  savedTemplate,
  colorMode,
  euiTheme,
  isApproximate,
  projectRouting,
  searchSessionId,
  query,
  filters,
  esqlVariables,
  isFetchContextReady = true,
  isInteractive,
  hostListens = false,
  requestAdapter,
  setApproximationApplied,
}: UseCustomContentHtmlParams): UseCustomContentHtmlResult {
  const [filledHtml, setFilledHtml] = useState('');
  // Read when a fetch starts, without making each render a reason to fetch again.
  const latestFilledHtml = useLatest(filledHtml);
  const [columns, setColumns] = useState<ResultColumns>(NO_COLUMNS);
  // Once for each panel shown: a new one on every fetch would reload the frame on every refresh.
  const [interactionNonce] = useState(createInteractionNonce);
  // A panel with queries starts loading, so its host never sees it as done before it has fetched.
  const [isLoading, setIsLoading] = useState(
    () => Boolean(savedTemplate?.trim()) && esqlQueries.length > 0
  );
  const [error, setError] = useState<string | undefined>();

  const trimmedTemplate = savedTemplate?.trim() || undefined;
  const { http, search, getNow } = services;
  // Callers build the list inline, so compare it by value to keep it from refetching on every render.
  const stableEsqlQueries = useStableList(esqlQueries);

  useEffect(() => {
    if (trimmedTemplate && stableEsqlQueries.length === 0) {
      setFilledHtml(
        scopeInteractionAttributes(stripMarkdownFences(trimmedTemplate), interactionNonce)
      );
      setColumns(NO_COLUMNS);
      setIsLoading(false);
      setError(undefined);
      return;
    }

    if (trimmedTemplate && !isFetchContextReady) {
      setIsLoading(true);
      setError(undefined);
      return;
    }

    if (trimmedTemplate) {
      const controller = new AbortController();
      const template = scopeInteractionAttributes(
        stripMarkdownFences(trimmedTemplate),
        interactionNonce
      );

      let hasAllData = false;
      // Shows the first query's data while the others load. A failure is left to the final render.
      const showPartial = (datasets: TemplateDataset[]) => {
        fillTemplateDatasets(template, datasets)
          .then((rawHtml) => {
            if (controller.signal.aborted || hasAllData) return;
            setColumns(getResultColumns(stableEsqlQueries, datasets));
            setFilledHtml(rawHtml);
          })
          .catch(() => {});
      };

      const fetchDatasets = (onPartial?: (datasets: TemplateDataset[]) => void) =>
        fetchEsqlDatasets(search, http, stableEsqlQueries, timeRange, controller.signal, {
          isApproximate,
          projectRouting,
          searchSessionId,
          // A refetch the panel starts itself (a template or query edit) stays in the dashboard's session and its now, like Lens.
          now: getNow?.(),
          query,
          filters,
          esqlVariables,
          requestAdapter,
          onPartial,
        });

      setIsLoading(true);
      setError(undefined);
      // Only a panel that shows nothing yet, with a template that shows its pending sections as
      // loading, is rendered before every query returns: a refetch keeps the data on screen until then.
      (stableEsqlQueries.length > 1 && !latestFilledHtml.current
        ? hasLoadingStates(template).then((isProgressive) =>
            fetchDatasets(isProgressive ? showPartial : undefined)
          )
        : fetchDatasets()
      )
        .then(({ datasets, approximationApplied }) => {
          hasAllData = true;
          if (!controller.signal.aborted) {
            setApproximationApplied?.(approximationApplied);
            setColumns(getResultColumns(stableEsqlQueries, datasets));
          }
          return fillTemplateDatasets(template, datasets);
        })
        .then((rawHtml) => {
          if (controller.signal.aborted) return;
          setFilledHtml(rawHtml);
          setIsLoading(false);
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
            return;
          }
          setApproximationApplied?.(undefined);
          setError((err instanceof Error && err.message) || RENDER_ERROR_MESSAGE);
          setIsLoading(false);
        });

      return () => controller.abort();
    }

    setApproximationApplied?.(undefined);
    setFilledHtml('');
    setColumns(NO_COLUMNS);
    setError(undefined);
    setIsLoading(false);
  }, [
    embeddableId,
    stableEsqlQueries,
    generationVersion,
    trimmedTemplate,
    timeRange,
    isApproximate,
    projectRouting,
    searchSessionId,
    query,
    filters,
    esqlVariables,
    isFetchContextReady,
    requestAdapter,
    interactionNonce,
    http,
    search,
    getNow,
    setApproximationApplied,
    latestFilledHtml,
  ]);

  const listensToClicks = useMemo(
    () => hostListens && hasInteractionElements(filledHtml, interactionNonce),
    [hostListens, filledHtml, interactionNonce]
  );

  const html = useMemo(
    () =>
      filledHtml
        ? applyHtmlTheme(
            sanitizeHtml(filledHtml, getLinkBasePath(http), isInteractive, listensToClicks),
            colorMode,
            euiTheme
          )
        : '',
    [filledHtml, http, isInteractive, listensToClicks, colorMode, euiTheme]
  );

  return {
    html,
    columns,
    interactionNonce,
    listensToClicks,
    isLoading,
    error,
    noContent: !trimmedTemplate,
  };
}
