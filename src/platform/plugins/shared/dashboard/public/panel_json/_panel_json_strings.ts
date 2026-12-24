/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';

export const panelJsonStrings = {
  getNotAPanelError: () =>
    i18n.translate('dashboard.panelJson.notAPanelError', {
      defaultMessage:
        'The JSON doesn\'t describe a dashboard panel. Use the JSON from the "Export JSON" option of a panel, which includes the panel "type" and its "config".',
    }),
  getNoPanelsError: () =>
    i18n.translate('dashboard.panelJson.noPanelsError', {
      defaultMessage: "The JSON doesn't contain any panels.",
    }),
  getTooManyPanelsError: (count: number, maxPanels: number) =>
    i18n.translate('dashboard.panelJson.tooManyPanelsError', {
      defaultMessage:
        'The JSON contains {count} panels. You can import up to {maxPanels} panels at a time.',
      values: { count, maxPanels },
    }),
  getPanelTypeNotAvailableError: (type: string) =>
    i18n.translate('dashboard.panelJson.panelTypeNotAvailableError', {
      defaultMessage: 'Panels of type "{type}" aren\'t available.',
      values: { type },
    }),
  getPanelsNotSupportedError: (count: number, reason?: string) =>
    reason
      ? i18n.translate('dashboard.panelJson.panelsNotSupportedWithReasonError', {
          defaultMessage:
            "{count, plural, one {This panel can't} other {These panels can't}} be imported: {reason}",
          values: { count, reason },
        })
      : i18n.translate('dashboard.panelJson.panelsNotSupportedError', {
          defaultMessage:
            "{count, plural, one {This panel can't} other {These panels can't}} be imported.",
          values: { count },
        }),
  getTabDescription: () =>
    i18n.translate('dashboard.panelJson.tabDescription', {
      defaultMessage:
        'Use JSON obtained from the "Export JSON" option available in a panel\'s menu or when several panels are selected.',
    }),
  getEditorLabel: () =>
    i18n.translate('dashboard.panelJson.editorLabel', {
      defaultMessage: 'Panel JSON',
    }),
  getImportButtonLabel: () =>
    i18n.translate('dashboard.panelJson.importButtonLabel', {
      defaultMessage: 'Import',
    }),
  getImportingLabel: () =>
    i18n.translate('dashboard.panelJson.importingLabel', {
      defaultMessage: 'Importing…',
    }),
  getImportSuccess: (count: number, title?: string) => {
    if (count > 1) {
      return i18n.translate('dashboard.panelJson.panelsImportedSuccess', {
        defaultMessage: '{count} panels imported successfully.',
        values: { count },
      });
    }
    return title
      ? i18n.translate('dashboard.panelJson.panelImportedSuccess', {
          defaultMessage: 'Panel "{title}" imported successfully.',
          values: { title },
        })
      : i18n.translate('dashboard.panelJson.untitledPanelImportedSuccess', {
          defaultMessage: 'Panel imported successfully.',
        });
  },
  getPanelsCopiedSuccess: (count: number) =>
    i18n.translate('dashboard.panelJson.panelsCopiedSuccess', {
      defaultMessage: '{count, plural, one {Panel copied} other {# panels copied}}',
      values: { count },
    }),
  getPanelsNotCopiedHeading: (count: number) =>
    i18n.translate('dashboard.panelJson.panelsNotCopiedHeading', {
      defaultMessage:
        "{count, plural, one {This panel can't be copied:} other {These panels can't be copied:}}",
      values: { count },
    }),
  getNoPanelsCanBeCopiedError: () =>
    i18n.translate('dashboard.panelJson.noPanelsCanBeCopiedError', {
      defaultMessage: 'None of the selected panels can be copied.',
    }),
  getCopyPanelsErrorTitle: () =>
    i18n.translate('dashboard.panelJson.copyPanelsErrorTitle', {
      defaultMessage: 'Unable to copy panels',
    }),
  getCancelButtonLabel: () =>
    i18n.translate('dashboard.panelJson.cancelButtonLabel', {
      defaultMessage: 'Cancel',
    }),
  getEmptyInputStatus: () =>
    i18n.translate('dashboard.panelJson.emptyInputStatus', {
      defaultMessage: 'Paste or upload JSON to continue',
    }),
  getValidatingStatus: () =>
    i18n.translate('dashboard.panelJson.validatingStatus', {
      defaultMessage: 'Checking JSON…',
    }),
  getFixErrorsStatus: () =>
    i18n.translate('dashboard.panelJson.fixErrorsStatus', {
      defaultMessage: 'Fix the JSON to continue',
    }),
  getImportPanelsErrorTitle: () =>
    i18n.translate('dashboard.panelJson.importPanelsErrorTitle', {
      defaultMessage: 'Unable to import panels',
    }),
  getServerValidationErrorTitle: () =>
    i18n.translate('dashboard.panelJson.serverValidationErrorTitle', {
      defaultMessage: 'The JSON could not be imported.',
    }),
  getServerValidationErrorText: () =>
    i18n.translate('dashboard.panelJson.serverValidationErrorText', {
      defaultMessage:
        'Make sure it contains the full panel definition and was exported from the "Export JSON" panel option.',
    }),
  getWarningsSummary: (count: number) =>
    i18n.translate('dashboard.panelJson.warningsSummary', {
      defaultMessage: '{count} item{count, plural, one {} other {s}} removed from the copied JSON.',
      values: { count },
    }),
  getImportWarningsSummary: (count: number) =>
    i18n.translate('dashboard.panelJson.importWarningsSummary', {
      defaultMessage:
        '{count} item{count, plural, one {} other {s}} removed from the imported JSON.',
      values: { count },
    }),
  getMissingDataViewsSummary: (count: number) =>
    i18n.translate('dashboard.panelJson.missingDataViewsSummary', {
      defaultMessage:
        "The JSON uses {count, plural, one {a data view that doesn't} other {# data views that don't}} exist in this space. Panels that use {count, plural, one {it} other {them}} show an error until you create {count, plural, one {it} other {them}} or edit those panels.",
      values: { count },
    }),
};
