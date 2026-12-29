/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const TABLE_TRANSLATIONS = {
  entity: i18n.translate('xpack.nightshift.investigations.table.entity', {
    defaultMessage: 'investigation',
  }),
  entityPlural: i18n.translate('xpack.nightshift.investigations.table.entityPlural', {
    defaultMessage: 'investigations',
  }),
  caption: i18n.translate('xpack.nightshift.investigations.table.caption', {
    defaultMessage: 'Investigations',
  }),
  searchPlaceholder: i18n.translate('xpack.nightshift.investigations.table.searchPlaceholder', {
    defaultMessage: 'Search investigations or descriptions',
  }),
  columnInvestigation: i18n.translate('xpack.nightshift.investigations.table.columnInvestigation', {
    defaultMessage: 'Investigation',
  }),
  columnCreated: i18n.translate('xpack.nightshift.investigations.table.columnCreated', {
    defaultMessage: 'Created',
  }),
  columnUpdated: i18n.translate('xpack.nightshift.investigations.table.columnUpdated', {
    defaultMessage: 'Last updated',
  }),
  columnActions: i18n.translate('xpack.nightshift.investigations.table.columnActions', {
    defaultMessage: 'Actions',
  }),
  untitled: i18n.translate('xpack.nightshift.investigations.table.untitled', {
    defaultMessage: 'Untitled investigation',
  }),
  noMatchesTitle: i18n.translate('xpack.nightshift.investigations.table.noMatchesTitle', {
    defaultMessage: 'No matching investigations',
  }),
  noMatchesBody: i18n.translate('xpack.nightshift.investigations.table.noMatchesBody', {
    defaultMessage: 'Try a different search term or adjust your filters.',
  }),
  loadError: i18n.translate('xpack.nightshift.investigations.table.loadError', {
    defaultMessage: 'Unable to load investigations',
  }),
  showing: (first: number, last: number, total: number) =>
    i18n.translate('xpack.nightshift.investigations.table.showing', {
      defaultMessage:
        'Showing {first}-{last} of {total} {total, plural, one {investigation} other {investigations}}',
      values: { first, last, total },
    }),
  showingAll: (total: number) =>
    i18n.translate('xpack.nightshift.investigations.table.showingAll', {
      defaultMessage: 'Showing {total} {total, plural, one {investigation} other {investigations}}',
      values: { total },
    }),
};
