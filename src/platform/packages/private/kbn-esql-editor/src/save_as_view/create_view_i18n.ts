/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';

export const createViewLabel = i18n.translate('esqlEditor.createView.openModalTooltip', {
  defaultMessage: 'Create view',
});

export const nameLabel = i18n.translate('esqlEditor.saveAsView.nameLabel', {
  defaultMessage: 'Name',
});

export const namePlaceholder = i18n.translate('esqlEditor.saveAsView.namePlaceholder', {
  defaultMessage: 'e.g. my-view',
});

export const nameDescription = i18n.translate('esqlEditor.saveAsView.nameDescription', {
  defaultMessage:
    'Must not match an existing index, data stream, alias, external dataset, or view.',
});

export const descriptionLabel = i18n.translate('esqlEditor.saveAsView.descriptionLabel', {
  defaultMessage: 'Description (optional)',
});

export const descriptionPlaceholder = i18n.translate(
  'esqlEditor.saveAsView.descriptionPlaceholder',
  {
    defaultMessage: 'Describe this view',
  }
);

export const descriptionDescription = i18n.translate(
  'esqlEditor.saveAsView.descriptionDescription',
  {
    defaultMessage: 'Add a brief description to help identify this view.',
  }
);

export const queryLabel = i18n.translate('esqlEditor.saveAsView.queryLabel', {
  defaultMessage: 'Query',
});

export const cancelButtonLabel = i18n.translate('esqlEditor.saveAsView.cancelButtonLabel', {
  defaultMessage: 'Cancel',
});

export const createButtonLabel = i18n.translate('esqlEditor.createView.createButtonLabel', {
  defaultMessage: 'Create',
});

export const closeButtonLabel = i18n.translate('esqlEditor.createView.closeButtonLabel', {
  defaultMessage: 'Close',
});

export const nameRequiredErrorMessage = i18n.translate(
  'esqlEditor.saveAsView.nameRequiredErrorMessage',
  {
    defaultMessage: 'Enter a name.',
  }
);

export const nameInvalidFormatErrorMessage = i18n.translate(
  'esqlEditor.saveAsView.nameInvalidFormatErrorMessage',
  {
    defaultMessage:
      'Use lowercase characters. Names can\'t start with -, _, or +, be . or .., or contain spaces, commas, \\, /, *, ?, ", <, >, |, #, or :.',
  }
);

export const nameTooLongErrorMessage = i18n.translate(
  'esqlEditor.saveAsView.nameTooLongErrorMessage',
  {
    defaultMessage: 'Name cannot be longer than 255 bytes.',
  }
);

export const descriptionTooLongErrorMessage = i18n.translate(
  'esqlEditor.saveAsView.descriptionTooLongErrorMessage',
  {
    defaultMessage: 'Description cannot be longer than 1,000 characters.',
  }
);

export const viewAlreadyExistsErrorMessage = i18n.translate(
  'esqlEditor.saveAsView.viewAlreadyExistsErrorMessage',
  {
    defaultMessage: 'A view with this name already exists.',
  }
);

export const nameConflictErrorMessage = i18n.translate(
  'esqlEditor.saveAsView.nameConflictErrorMessage',
  {
    defaultMessage: 'This name is already used by another Elasticsearch resource.',
  }
);

export const errorDetailsAriaLabel = i18n.translate('esqlEditor.saveAsView.errorDetailsAriaLabel', {
  defaultMessage: 'Show Elasticsearch error details',
});

export const createErrorTitle = i18n.translate('esqlEditor.createView.createErrorTitle', {
  defaultMessage: 'Unable to create ES|QL view',
});

export const queryTooLongErrorMessage = i18n.translate(
  'esqlEditor.saveAsView.queryTooLongErrorMessage',
  {
    defaultMessage: 'Query cannot be longer than 100,000 characters.',
  }
);

export const querySyntaxErrorMessage = (details: string) =>
  i18n.translate('esqlEditor.saveAsView.querySyntaxErrorMessage', {
    defaultMessage: 'Fix the ES|QL syntax: {details}',
    values: { details },
  });

export const applyViewErrorTitle = i18n.translate('esqlEditor.createView.applyViewErrorTitle', {
  defaultMessage: 'The view was created, but the query could not be updated to use it',
});

export const createSuccessTitle = (name: string) =>
  i18n.translate('esqlEditor.createView.createSuccessTitle', {
    defaultMessage: 'View "{name}" was created.',
    values: { name },
  });

export const createWarningTitle = (name: string) =>
  i18n.translate('esqlEditor.createView.createWarningTitle', {
    defaultMessage: 'View "{name}" was created, but its query has validation warnings.',
    values: { name },
  });
