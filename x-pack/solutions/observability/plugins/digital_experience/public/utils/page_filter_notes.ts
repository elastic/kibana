/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { PageFilterScope } from '../../common/page_filter_scope';

// What a panel says when a page filter is set that it can't narrow, instead of showing numbers of
// the whole application as if they were the page's.

export const REQUESTS_NOTE = i18n.translate('xpack.digitalExperience.pageFilterNotes.requests', {
  defaultMessage:
    'Not narrowed by the page filter: HTTP requests carry the URL they request, not the page that sent them.',
});

export const VITALS_URL_TEXT_NOTE = i18n.translate(
  'xpack.digitalExperience.pageFilterNotes.vitalsUrlText',
  {
    defaultMessage: 'Web vitals are not narrowed by URL contains: they carry no URL.',
  }
);

export const JS_ERRORS_URL_TEXT_NOTE = i18n.translate(
  'xpack.digitalExperience.pageFilterNotes.jsErrorsUrlText',
  {
    defaultMessage: 'JS errors are not narrowed by URL contains: they carry no URL.',
  }
);

export const VITALS_AND_JS_ERRORS_URL_TEXT_NOTE = i18n.translate(
  'xpack.digitalExperience.pageFilterNotes.vitalsAndJsErrorsUrlText',
  {
    defaultMessage: 'Web vitals and JS errors are not narrowed by URL contains: they carry no URL.',
  }
);

export const CLICKS_URL_TEXT_NOTE = i18n.translate(
  'xpack.digitalExperience.pageFilterNotes.clicksUrlText',
  {
    defaultMessage:
      'Clicks are not narrowed by URL contains: only frustration signals carry a URL.',
  }
);

export const TOP_PAGES_URL_TEXT_NOTE = i18n.translate(
  'xpack.digitalExperience.pageFilterNotes.topPagesUrlText',
  {
    defaultMessage:
      'With URL contains, the web vitals and JS errors of a page are those of its route: they carry no URL.',
  }
);

export const ERROR_FREE_URL_TEXT_NOTE = i18n.translate(
  'xpack.digitalExperience.pageFilterNotes.errorFreeUrlText',
  {
    defaultMessage:
      'Not known with URL contains: JS errors carry no URL, so the sessions with an error on the page cannot be told.',
  }
);

export const ERROR_FREE_PAGE_NOTE = i18n.translate(
  'xpack.digitalExperience.pageFilterNotes.errorFreePage',
  {
    defaultMessage:
      'Of the sessions that viewed the page, the share without a JS error on it. Failed requests belong to no page, so they are left out.',
  }
);

export const SESSIONS_PAGE_NOTE = i18n.translate(
  'xpack.digitalExperience.pageFilterNotes.sessionsPage',
  {
    defaultMessage: 'Sessions that viewed the page.',
  }
);

/** Says which of the Overview's page filters a tab can't apply, as they are still set. */
export const unappliedPageFiltersNote = (labels: string[]): string =>
  i18n.translate('xpack.digitalExperience.pageFilterNotes.unappliedOnTab', {
    defaultMessage:
      '{count, plural, one {The filter} other {The filters}} {labels} set on the Overview {count, plural, one {does} other {do}} not apply to this tab.',
    values: { labels: labels.join(', '), count: labels.length },
  });

/** The notes of a panel for the filters that are set, in the order the panel lists them. */
export const scopeNoteOf = (
  { hasPageFilter, hasUrlText }: PageFilterScope,
  notes: { requests?: boolean; urlText?: string }
): string | undefined => {
  const lines = [
    ...(notes.requests && hasPageFilter ? [REQUESTS_NOTE] : []),
    ...(notes.urlText && hasUrlText ? [notes.urlText] : []),
  ];
  return lines.length > 0 ? lines.join(' ') : undefined;
};
