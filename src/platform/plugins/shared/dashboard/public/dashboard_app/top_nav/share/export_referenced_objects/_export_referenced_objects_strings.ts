/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';

export const exportReferencedObjectsStrings = {
  getMenuItemLabel: () =>
    i18n.translate('dashboard.exportReferencedObjects.menuItemLabel', {
      defaultMessage: 'Export with referenced objects',
    }),
  getExportSelectedButtonLabel: (count: number) =>
    count === 0
      ? exportReferencedObjectsStrings.getMenuItemLabel()
      : i18n.translate('dashboard.exportReferencedObjects.exportSelectedCountButtonLabel', {
          defaultMessage:
            'Export {count, plural, one {# dashboard} other {# dashboards}} with referenced objects',
          values: { count },
        }),
  getUnsavedTitle: () =>
    i18n.translate('dashboard.exportReferencedObjects.unsavedTitle', {
      defaultMessage: 'Save the dashboard first',
    }),
  getUnsavedText: () =>
    i18n.translate('dashboard.exportReferencedObjects.unsavedText', {
      defaultMessage: 'Only saved dashboards can be exported with their referenced objects.',
    }),
  getProblemsTitle: (count: number) =>
    i18n.translate('dashboard.exportReferencedObjects.problemsTitle', {
      defaultMessage:
        '{count, plural, one {# export problem} other {# export problems}}: these will be missing in the destination',
      values: { count },
    }),
  getProblemText: ({ type, id, message }: { type: string; id: string; message: string }) =>
    i18n.translate('dashboard.exportReferencedObjects.problemText', {
      defaultMessage: '{type} {id}: {message}',
      values: { type, id, message },
    }),
  getExportFileTypeLabel: () =>
    i18n.translate('dashboard.exportJsonFiles.exportFileTypeLabel', {
      defaultMessage: 'Export file',
    }),
  getGenericErrorText: () =>
    i18n.translate('dashboard.exportJsonFiles.genericErrorText', {
      defaultMessage: 'Something went wrong. Try again, or check the Kibana server logs.',
    }),
  getUnsavedChangesProblem: () =>
    i18n.translate('dashboard.exportJsonFiles.unsavedChangesProblem', {
      defaultMessage: "This export uses the saved dashboard. Your unsaved changes aren't included.",
    }),
  getShowDetails: () =>
    i18n.translate('dashboard.exportJsonFiles.showProblemDetails', {
      defaultMessage: 'Show details',
    }),
  getHideDetails: () =>
    i18n.translate('dashboard.exportJsonFiles.hideProblemDetails', {
      defaultMessage: 'Hide details',
    }),
  getFilterErrorTitle: () =>
    i18n.translate('dashboard.exportJsonFiles.filterErrorTitle', {
      defaultMessage: "The export with your selection couldn't be prepared",
    }),
  getRetryLabel: () =>
    i18n.translate('dashboard.exportJsonFiles.retryFilterLabel', {
      defaultMessage: 'Retry',
    }),
};
