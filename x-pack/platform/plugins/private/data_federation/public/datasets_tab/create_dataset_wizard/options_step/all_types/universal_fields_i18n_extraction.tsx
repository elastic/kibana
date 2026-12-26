/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/*
 * Static copies of the `forms.dataset.fields` messages in `dataset_fields.json` so i18n extraction
 * can find them; the runtime ids are built dynamically in `dataset_field.ts`. Never import this file.
 * Ids and default messages must match the JSON definitions.
 */

import React from 'react';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';

export const fileExclusionsFieldMessages = {
  label: i18n.translate('xpack.dataFederation.createDatasetForm.fields.file_exclusions.label', {
    defaultMessage: 'File exclusions',
  }),
  helpText: (
    <FormattedMessage
      id="xpack.dataFederation.createDatasetForm.fields.file_exclusions.helpText"
      defaultMessage="{defaultValue} by default"
      values={{ defaultValue: '' }}
    />
  ),
  infoText: i18n.translate(
    'xpack.dataFederation.createDatasetForm.fields.file_exclusions.infoText',
    {
      defaultMessage:
        'Patterns naming objects to drop from wildcard discovery. Default skips files starting with _ or . and _temporary/ and _delta_log/ directories. Setting replaces the default list entirely.',
    }
  ),
};

export const partitionDetectionFieldMessages = {
  label: i18n.translate('xpack.dataFederation.createDatasetForm.fields.partition_detection.label', {
    defaultMessage: 'Partition detection',
  }),
  helpText: (
    <FormattedMessage
      id="xpack.dataFederation.createDatasetForm.fields.partition_detection.helpText"
      defaultMessage="{defaultValue} by default"
      values={{ defaultValue: '' }}
    />
  ),
  infoText: i18n.translate(
    'xpack.dataFederation.createDatasetForm.fields.partition_detection.infoText',
    { defaultMessage: 'How partitions are discovered in the resource path' }
  ),
  placeholder: i18n.translate(
    'xpack.dataFederation.createDatasetForm.fields.partition_detection.placeholder',
    { defaultMessage: 'Select partition detection' }
  ),
  options: {
    auto: i18n.translate(
      'xpack.dataFederation.createDatasetForm.fields.partition_detection.options.auto.label',
      { defaultMessage: 'Auto' }
    ),
    autoDescription: i18n.translate(
      'xpack.dataFederation.createDatasetForm.fields.partition_detection.options.auto.description',
      { defaultMessage: 'Detect partitions automatically from the resource path.' }
    ),
    hive: i18n.translate(
      'xpack.dataFederation.createDatasetForm.fields.partition_detection.options.hive.label',
      { defaultMessage: 'Hive-style (key=value)' }
    ),
    hiveDescription: i18n.translate(
      'xpack.dataFederation.createDatasetForm.fields.partition_detection.options.hive.description',
      { defaultMessage: 'Use Hive-style partition directories (key=value).' }
    ),
    template: i18n.translate(
      'xpack.dataFederation.createDatasetForm.fields.partition_detection.options.template.label',
      { defaultMessage: 'Template' }
    ),
    templateDescription: i18n.translate(
      'xpack.dataFederation.createDatasetForm.fields.partition_detection.options.template.description',
      { defaultMessage: 'Read partition values from path template.' }
    ),
    none: i18n.translate(
      'xpack.dataFederation.createDatasetForm.fields.partition_detection.options.none.label',
      { defaultMessage: 'No partition detection' }
    ),
    noneDescription: i18n.translate(
      'xpack.dataFederation.createDatasetForm.fields.partition_detection.options.none.description',
      { defaultMessage: 'Do not infer partitions from the path.' }
    ),
  },
};

export const partitionPathFieldMessages = {
  label: i18n.translate('xpack.dataFederation.createDatasetForm.fields.partition_path.label', {
    defaultMessage: 'Partition path template',
  }),
  infoText: i18n.translate(
    'xpack.dataFederation.createDatasetForm.fields.partition_path.infoText',
    {
      defaultMessage:
        'Only used when partition detection is Template. If your partition path is not available, create a custom one.',
    }
  ),
  placeholder: i18n.translate(
    'xpack.dataFederation.createDatasetForm.fields.partition_path.placeholder',
    { defaultMessage: 'Select or enter a partition path' }
  ),
};

export const errorModeFieldMessages = {
  label: i18n.translate('xpack.dataFederation.createDatasetForm.fields.error_mode.label', {
    defaultMessage: 'Error mode',
  }),
  helpText: (
    <FormattedMessage
      id="xpack.dataFederation.createDatasetForm.fields.error_mode.helpText"
      defaultMessage="{defaultValue} by default"
      values={{ defaultValue: '' }}
    />
  ),
  infoText: i18n.translate('xpack.dataFederation.createDatasetForm.fields.error_mode.infoText', {
    defaultMessage: 'What happens when a row cannot be parsed.',
  }),
  placeholder: i18n.translate(
    'xpack.dataFederation.createDatasetForm.fields.error_mode.placeholder',
    { defaultMessage: 'Select error mode' }
  ),
  options: {
    failFast: i18n.translate(
      'xpack.dataFederation.createDatasetForm.fields.error_mode.options.fail_fast.label',
      { defaultMessage: 'Fail fast' }
    ),
    failFastDescription: i18n.translate(
      'xpack.dataFederation.createDatasetForm.fields.error_mode.options.fail_fast.description',
      { defaultMessage: 'Stop the query at the first error.' }
    ),
    skipRow: i18n.translate(
      'xpack.dataFederation.createDatasetForm.fields.error_mode.options.skip_row.label',
      { defaultMessage: 'Skip row' }
    ),
    skipRowDescription: i18n.translate(
      'xpack.dataFederation.createDatasetForm.fields.error_mode.options.skip_row.description',
      { defaultMessage: 'Skip rows with errors and continue the query.' }
    ),
    nullField: i18n.translate(
      'xpack.dataFederation.createDatasetForm.fields.error_mode.options.null_field.label',
      { defaultMessage: 'Null field' }
    ),
    nullFieldDescription: i18n.translate(
      'xpack.dataFederation.createDatasetForm.fields.error_mode.options.null_field.description',
      {
        defaultMessage:
          'Replace values that cause errors with null and keep the row. Rows that can’t be read are skipped.',
      }
    ),
  },
};

export const maxErrorsFieldMessages = {
  label: i18n.translate('xpack.dataFederation.createDatasetForm.fields.max_errors.label', {
    defaultMessage: 'Maximum errors',
  }),
  infoText: i18n.translate('xpack.dataFederation.createDatasetForm.fields.max_errors.infoText', {
    defaultMessage:
      'Maximum number of row errors before failing. If left blank, there is no limit.',
  }),
  placeholder: i18n.translate(
    'xpack.dataFederation.createDatasetForm.fields.max_errors.placeholder',
    { defaultMessage: 'Enter a number of errors' }
  ),
};

export const maxErrorRatioFieldMessages = {
  label: i18n.translate('xpack.dataFederation.createDatasetForm.fields.max_error_ratio.label', {
    defaultMessage: 'Maximum error rate',
  }),
  helpText: (
    <FormattedMessage
      id="xpack.dataFederation.createDatasetForm.fields.max_error_ratio.helpText"
      defaultMessage="{defaultValue} by default"
      values={{ defaultValue: '' }}
    />
  ),
  infoText: i18n.translate(
    'xpack.dataFederation.createDatasetForm.fields.max_error_ratio.infoText',
    { defaultMessage: 'Maximum ratio of row errors before failing (0 to 1).' }
  ),
  placeholder: i18n.translate(
    'xpack.dataFederation.createDatasetForm.fields.max_error_ratio.placeholder',
    { defaultMessage: 'Enter a ratio between 0 and 1' }
  ),
};
