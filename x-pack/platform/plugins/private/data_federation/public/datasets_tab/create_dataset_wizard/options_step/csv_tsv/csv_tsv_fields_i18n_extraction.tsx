/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/*
 * Static copies of the csv and tsv `forms.dataset.format` field messages in `dataset_fields.json` so
 * i18n extraction can find them; the runtime ids are built dynamically in `dataset_field.ts`.
 * Never import this file.
 * Ids and default messages must match the JSON definitions.
 */

import React from 'react';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';

export const delimiterFieldMessages = {
  label: i18n.translate('xpack.dataFederation.createDatasetForm.fields.delimiter.label', {
    defaultMessage: 'Delimiter',
  }),
  helpText: (
    <FormattedMessage
      id="xpack.dataFederation.createDatasetForm.fields.delimiter.helpText"
      defaultMessage="{defaultValue} by default"
      values={{ defaultValue: '' }}
    />
  ),
  infoText: i18n.translate('xpack.dataFederation.createDatasetForm.fields.delimiter.infoText', {
    defaultMessage:
      'The character that separates fields. If your delimiter is not available, create a custom one.',
  }),
  placeholder: i18n.translate(
    'xpack.dataFederation.createDatasetForm.fields.delimiter.placeholder',
    { defaultMessage: 'Select or enter a delimiter' }
  ),
  options: {
    comma: i18n.translate(
      'xpack.dataFederation.createDatasetForm.fields.delimiter.options.comma.label',
      { defaultMessage: 'Comma (,)' }
    ),
    tab: i18n.translate(
      'xpack.dataFederation.createDatasetForm.fields.delimiter.options.tab.label',
      {
        defaultMessage: 'Tab (\\t)',
      }
    ),
    semicolon: i18n.translate(
      'xpack.dataFederation.createDatasetForm.fields.delimiter.options.semicolon.label',
      { defaultMessage: 'Semicolon (;)' }
    ),
    pipe: i18n.translate(
      'xpack.dataFederation.createDatasetForm.fields.delimiter.options.pipe.label',
      { defaultMessage: 'Pipe (|)' }
    ),
  },
};

export const modeFieldMessages = {
  label: i18n.translate('xpack.dataFederation.createDatasetForm.fields.mode.label', {
    defaultMessage: 'Quote mode',
  }),
  helpText: (
    <FormattedMessage
      id="xpack.dataFederation.createDatasetForm.fields.mode.helpText"
      defaultMessage="{defaultValue} by default"
      values={{ defaultValue: '' }}
    />
  ),
  infoText: i18n.translate('xpack.dataFederation.createDatasetForm.fields.mode.infoText', {
    defaultMessage: 'How quoting and escaping are handled while reading fields.',
  }),
  placeholder: i18n.translate('xpack.dataFederation.createDatasetForm.fields.mode.placeholder', {
    defaultMessage: 'Select quote mode',
  }),
  options: {
    quoted: i18n.translate(
      'xpack.dataFederation.createDatasetForm.fields.mode.options.quoted.label',
      {
        defaultMessage: 'Quoted',
      }
    ),
    quotedDescription: i18n.translate(
      'xpack.dataFederation.createDatasetForm.fields.mode.options.quoted.description',
      { defaultMessage: 'Fields may be wrapped in quote characters.' }
    ),
    escaped: i18n.translate(
      'xpack.dataFederation.createDatasetForm.fields.mode.options.escaped.label',
      { defaultMessage: 'Escaped' }
    ),
    escapedDescription: i18n.translate(
      'xpack.dataFederation.createDatasetForm.fields.mode.options.escaped.description',
      { defaultMessage: 'Special characters are escaped within fields.' }
    ),
    plain: i18n.translate(
      'xpack.dataFederation.createDatasetForm.fields.mode.options.plain.label',
      {
        defaultMessage: 'Plain',
      }
    ),
    plainDescription: i18n.translate(
      'xpack.dataFederation.createDatasetForm.fields.mode.options.plain.description',
      { defaultMessage: 'Fields are read without quoting rules.' }
    ),
  },
};

export const headerRowFieldMessages = {
  label: i18n.translate('xpack.dataFederation.createDatasetForm.fields.header_row.label', {
    defaultMessage: 'Header row',
  }),
  helpText: (
    <FormattedMessage
      id="xpack.dataFederation.createDatasetForm.fields.header_row.helpText"
      defaultMessage="{defaultValue} by default"
      values={{ defaultValue: '' }}
    />
  ),
  infoText: i18n.translate('xpack.dataFederation.createDatasetForm.fields.header_row.infoText', {
    defaultMessage: 'Whether the first row holds column names rather than data.',
  }),
  placeholder: i18n.translate(
    'xpack.dataFederation.createDatasetForm.fields.header_row.placeholder',
    { defaultMessage: 'Select header row' }
  ),
  options: {
    trueDescription: i18n.translate(
      'xpack.dataFederation.createDatasetForm.fields.header_row.options.true.description',
      { defaultMessage: 'First row holds column names.' }
    ),
    falseDescription: i18n.translate(
      'xpack.dataFederation.createDatasetForm.fields.header_row.options.false.description',
      { defaultMessage: 'First row has data.' }
    ),
  },
};

export const skipRowsFieldMessages = {
  label: i18n.translate('xpack.dataFederation.createDatasetForm.fields.skip_rows.label', {
    defaultMessage: 'Skip rows',
  }),
  helpText: (
    <FormattedMessage
      id="xpack.dataFederation.createDatasetForm.fields.skip_rows.helpText"
      defaultMessage="{defaultValue} by default"
      values={{ defaultValue: '' }}
    />
  ),
  infoText: i18n.translate('xpack.dataFederation.createDatasetForm.fields.skip_rows.infoText', {
    defaultMessage:
      'Number of leading rows to skip before reading data. Blank and comment lines do not count.',
  }),
  placeholder: i18n.translate(
    'xpack.dataFederation.createDatasetForm.fields.skip_rows.placeholder',
    { defaultMessage: 'e.g. 0' }
  ),
};

export const datetimeFormatFieldMessages = {
  label: i18n.translate('xpack.dataFederation.createDatasetForm.fields.datetime_format.label', {
    defaultMessage: 'Date and time format',
  }),
  helpText: (
    <FormattedMessage
      id="xpack.dataFederation.createDatasetForm.fields.datetime_format.helpText"
      defaultMessage="{defaultValue} by default (ISO-8601)"
      values={{ defaultValue: '' }}
    />
  ),
  infoText: i18n.translate(
    'xpack.dataFederation.createDatasetForm.fields.datetime_format.infoText',
    {
      defaultMessage:
        'Pattern used to parse date and time values. If your datetime format is not available, create a custom one.',
    }
  ),
  placeholder: i18n.translate(
    'xpack.dataFederation.createDatasetForm.fields.datetime_format.placeholder',
    { defaultMessage: 'Select or enter a datetime format' }
  ),
};

export const nullValueFieldMessages = {
  label: i18n.translate('xpack.dataFederation.createDatasetForm.fields.null_value.label', {
    defaultMessage: 'Null value',
  }),
  helpText: (
    <FormattedMessage
      id="xpack.dataFederation.createDatasetForm.fields.null_value.helpText"
      defaultMessage="{defaultValue} by default"
      values={{ defaultValue: '' }}
    />
  ),
  infoText: i18n.translate('xpack.dataFederation.createDatasetForm.fields.null_value.infoText', {
    defaultMessage:
      'The string treated as null, for example NULL or NA. If your null value is not available, create a custom one.',
  }),
  placeholder: i18n.translate(
    'xpack.dataFederation.createDatasetForm.fields.null_value.placeholder',
    { defaultMessage: 'Select or enter a null value' }
  ),
};

export const encodingFieldMessages = {
  label: i18n.translate('xpack.dataFederation.createDatasetForm.fields.encoding.label', {
    defaultMessage: 'Encoding',
  }),
  helpText: (
    <FormattedMessage
      id="xpack.dataFederation.createDatasetForm.fields.encoding.helpText"
      defaultMessage="{defaultValue} by default"
      values={{ defaultValue: '' }}
    />
  ),
  infoText: i18n.translate('xpack.dataFederation.createDatasetForm.fields.encoding.infoText', {
    defaultMessage:
      'Character encoding of the file. If your encoding is not available, create a custom one.',
  }),
  placeholder: i18n.translate(
    'xpack.dataFederation.createDatasetForm.fields.encoding.placeholder',
    { defaultMessage: 'Select or enter an encoding' }
  ),
  options: {
    utf8: i18n.translate(
      'xpack.dataFederation.createDatasetForm.fields.encoding.options.UTF-8.label',
      {
        defaultMessage: 'UTF-8',
      }
    ),
    utf16: i18n.translate(
      'xpack.dataFederation.createDatasetForm.fields.encoding.options.UTF-16.label',
      { defaultMessage: 'UTF-16' }
    ),
    iso88591: i18n.translate(
      'xpack.dataFederation.createDatasetForm.fields.encoding.options.ISO-8859-1.label',
      { defaultMessage: 'ISO-8859-1' }
    ),
    usAscii: i18n.translate(
      'xpack.dataFederation.createDatasetForm.fields.encoding.options.US-ASCII.label',
      { defaultMessage: 'US-ASCII' }
    ),
    windows1252: i18n.translate(
      'xpack.dataFederation.createDatasetForm.fields.encoding.options.windows-1252.label',
      { defaultMessage: 'windows-1252' }
    ),
  },
};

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
