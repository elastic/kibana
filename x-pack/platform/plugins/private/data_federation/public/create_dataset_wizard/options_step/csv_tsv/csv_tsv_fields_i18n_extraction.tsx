/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/*
 * Static copies of the `csv_fields.json` and `tsv_fields.json` messages so i18n extraction can find them; the
 * runtime ids are built dynamically in `csv_tsv_field_definitions.ts`. Never import this file.
 * Ids and default messages must match the JSON definitions.
 */

import React from 'react';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';

export const quoteFieldMessages = {
  label: i18n.translate('xpack.dataFederation.createDatasetForm.fields.quote.label', {
    defaultMessage: 'Quote character',
  }),
  helpText: (
    <FormattedMessage
      id="xpack.dataFederation.createDatasetForm.fields.quote.helpText"
      defaultMessage="{defaultValue} by default"
      values={{ defaultValue: '' }}
    />
  ),
  infoText: i18n.translate('xpack.dataFederation.createDatasetForm.fields.quote.infoText', {
    defaultMessage:
      "Character that surrounds field values. Enter 'none' to turn off quoting. Overrides Quote mode in Common settings.",
  }),
  placeholder: i18n.translate('xpack.dataFederation.createDatasetForm.fields.quote.placeholder', {
    defaultMessage: 'Enter a quote character',
  }),
};

export const escapeFieldMessages = {
  label: i18n.translate('xpack.dataFederation.createDatasetForm.fields.escape.label', {
    defaultMessage: 'Escape character',
  }),
  helpText: (
    <FormattedMessage
      id="xpack.dataFederation.createDatasetForm.fields.escape.helpText"
      defaultMessage="{defaultValue} by default"
      values={{ defaultValue: '' }}
    />
  ),
  infoText: i18n.translate('xpack.dataFederation.createDatasetForm.fields.escape.infoText', {
    defaultMessage:
      "Character used to escape special characters. Enter 'none' to turn off escaping. Overrides Quote mode in Common settings.",
  }),
  placeholder: i18n.translate('xpack.dataFederation.createDatasetForm.fields.escape.placeholder', {
    defaultMessage: 'Enter an escape character',
  }),
};

export const columnPrefixFieldMessages = {
  label: i18n.translate('xpack.dataFederation.createDatasetForm.fields.column_prefix.label', {
    defaultMessage: 'Column prefix',
  }),
  helpText: (
    <FormattedMessage
      id="xpack.dataFederation.createDatasetForm.fields.column_prefix.helpText"
      defaultMessage="{defaultValue} by default"
      values={{ defaultValue: '' }}
    />
  ),
  infoText: i18n.translate('xpack.dataFederation.createDatasetForm.fields.column_prefix.infoText', {
    defaultMessage: 'Prefix for generated column names when no header row is present.',
  }),
  placeholder: i18n.translate(
    'xpack.dataFederation.createDatasetForm.fields.column_prefix.placeholder',
    { defaultMessage: 'Enter a column prefix' }
  ),
};

export const trimSpacesFieldMessages = {
  label: i18n.translate('xpack.dataFederation.createDatasetForm.fields.trim_spaces.label', {
    defaultMessage: 'Trim whitespace',
  }),
  helpText: (
    <FormattedMessage
      id="xpack.dataFederation.createDatasetForm.fields.trim_spaces.helpText"
      defaultMessage="{defaultValue} by default"
      values={{ defaultValue: '' }}
    />
  ),
  infoText: i18n.translate('xpack.dataFederation.createDatasetForm.fields.trim_spaces.infoText', {
    defaultMessage: 'Remove surrounding ASCII whitespace from string field values.',
  }),
  placeholder: i18n.translate(
    'xpack.dataFederation.createDatasetForm.fields.trim_spaces.placeholder',
    { defaultMessage: 'Select trim spaces' }
  ),
};
