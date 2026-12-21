/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { createContext, useContext } from 'react';
import { EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { OverviewFilterName } from '../../common/overview_filters';

/** The Overview's page filters (`PAGE_FILTER_NAMES`). */
export type PageFilterName = Extract<OverviewFilterName, 'pageUrl' | 'pageContains'>;

const SelectedPageFiltersContext = createContext<readonly PageFilterName[]>([]);

/** Gives the Overview's panels the page filters with a selection, which some can't apply. */
export const SelectedPageFiltersProvider = SelectedPageFiltersContext.Provider;

export const useSelectedPageFilters = (): readonly PageFilterName[] =>
  useContext(SelectedPageFiltersContext);

const NO_URL_NOTE = i18n.translate('xpack.digitalExperience.pageFilterSupport.noUrlNote', {
  defaultMessage:
    "URL contains isn't applied: these events carry the route of their page but no URL. Filter by page instead.",
});

const HTTP_NOTE = i18n.translate('xpack.digitalExperience.pageFilterSupport.httpNote', {
  defaultMessage:
    "The page filter doesn't apply to failed HTTP requests: a request carries the URL it requests, not the page that sent it.",
});

const VERSIONS_URL_NOTE = i18n.translate(
  'xpack.digitalExperience.pageFilterSupport.versionsUrlNote',
  {
    defaultMessage:
      "URL contains isn't applied to the web vitals, JS errors and failed HTTP requests, which carry no URL or no page.",
  }
);

/**
 * The panels whose events don't all carry what the page filters match, with what to say: the
 * filters they don't apply and why. A panel shows the note instead of passing its numbers off as
 * the page's. `jsErrorsKpi` and the other KPI tiles have their own (`overview_kpis.tsx`).
 */
const PANEL_NOTES = {
  coreWebVitals: [['pageContains', NO_URL_NOTE]],
  vitalsTrend: [['pageContains', NO_URL_NOTE]],
  topErrors: [['pageContains', NO_URL_NOTE]],
  topClicks: [['pageContains', NO_URL_NOTE]],
  // The first of the selected filters that has a note says it; URL contains covers more.
  versions: [
    ['pageContains', VERSIONS_URL_NOTE],
    ['pageUrl', HTTP_NOTE],
  ],
} as const satisfies Record<string, ReadonlyArray<readonly [PageFilterName, string]>>;

export type PageFilterPanel = keyof typeof PANEL_NOTES;

/** What the panel doesn't apply of the selected page filters, `undefined` when it applies them. */
export const usePageFilterNote = (panel: PageFilterPanel): string | undefined => {
  const selected = useSelectedPageFilters();
  const notes: ReadonlyArray<readonly [PageFilterName, string]> = PANEL_NOTES[panel];
  return notes.find(([name]) => selected.includes(name))?.[1];
};

/** Whether failed HTTP requests, which no page filter narrows, show the application's. */
export const useIsHttpUnfiltered = (): boolean => useSelectedPageFilters().length > 0;

/** The note as a line under a panel's content. */
export function PageFilterNote({
  panel,
  'data-test-subj': dataTestSubj,
}: {
  panel: PageFilterPanel;
  'data-test-subj': string;
}) {
  const note = usePageFilterNote(panel);
  return note ? (
    <EuiText size="xs" color="subdued" data-test-subj={dataTestSubj}>
      {note}
    </EuiText>
  ) : null;
}

/** A panel's subtitle with the note after it. */
export const withNote = (subtitle: string | undefined, note: string | undefined) =>
  [subtitle, note].filter(Boolean).join(' ') || undefined;
