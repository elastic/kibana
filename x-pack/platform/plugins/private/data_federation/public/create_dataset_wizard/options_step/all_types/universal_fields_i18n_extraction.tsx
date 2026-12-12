/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/*
 * Static copies of the `universal_fields.json` messages so i18n extraction can find them; the
 * runtime ids are built dynamically in `csv_tsv_field_definitions.ts`. Never import this file.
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
