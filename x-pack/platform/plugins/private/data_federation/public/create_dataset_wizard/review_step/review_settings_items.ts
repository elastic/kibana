/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { decodeCsvCharacterSequence, type DatasetSettings } from '../../../common';
import { getSchemaResolutionDisplayLabel } from '../components/fields/schema_resolution_select';
import { getPartitionDetectionDisplayLabel } from '../components/fields/partition_detection_select';
import type { DatasetFormatFormValue } from '../create_dataset_form_state';
import { createDatasetWizardStrings } from '../create_dataset_wizard_i18n';
import { getManagedSettingKeys } from '../dataset_form_initial_values';
import { getFormatDisplayLabel } from '../define_step/fields/format_select';
import { getErrorModeDisplayLabel } from '../options_step/all_types/fields/error_mode_select';
import {
  getCsvTsvFieldDefinitions,
  getFieldLabel,
  getFieldValueLabel,
} from '../options_step/csv_tsv/csv_tsv_field_definitions';

type SettingValue = NonNullable<DatasetSettings[keyof DatasetSettings]>;

/**
 * Whether the value was set by the user (`custom`) or is an option the wizard preselects and
 * the user left untouched (`default`). Every setting in the request was set by the user.
 */
export type ReviewItemOrigin = 'custom' | 'default';

export interface ReviewItem {
  key: string;
  label: string;
  value: string;
  origin?: ReviewItemOrigin;
}

/** The wizard steps the review groups its rows by. */
export type ReviewStep = 'dataset' | 'additional' | 'mapping';

/** Labels for the settings, grouped by the step that sets them and in the order the form asks for them. */
const getSettingLabelsByStep = (format: DatasetFormatFormValue) =>
  ({
    dataset: [{ key: 'format', label: createDatasetWizardStrings.settingsFormatLabel }],
    additional: [
      ...getCsvTsvFieldDefinitions(format).map((definition) => ({
        key: definition.id,
        label: getFieldLabel(definition),
      })),
      { key: 'file_exclusions', label: createDatasetWizardStrings.settingsFileExclusionsLabel },
      {
        key: 'partition_detection',
        label: createDatasetWizardStrings.settingsPartitionDetectionLabel,
      },
      { key: 'partition_path', label: createDatasetWizardStrings.settingsPartitionPathLabel },
      { key: 'error_mode', label: createDatasetWizardStrings.settingsErrorModeLabel },
      { key: 'max_errors', label: createDatasetWizardStrings.settingsMaxErrorsLabel },
      { key: 'max_error_ratio', label: createDatasetWizardStrings.settingsMaxErrorRatioLabel },
    ],
    mapping: [
      { key: 'schema_resolution', label: createDatasetWizardStrings.settingsSchemaResolutionLabel },
    ],
  }) satisfies Record<ReviewStep, ReadonlyArray<{ key: string; label: string }>>;

/**
 * The settings the review lists, grouped by step: those the form manages. Settings it doesn't
 * manage are kept in the request but intentionally left out of the review. A managed setting
 * without a label is listed last in the Additional step under its key.
 */
const getReviewedSettingsByStep = (
  format: DatasetFormatFormValue
): Record<ReviewStep, ReadonlyArray<{ key: string; label: string }>> => {
  const managedKeys = getManagedSettingKeys();
  const labelsByStep = getSettingLabelsByStep(format);
  const labeledKeys = new Set(
    Object.values(labelsByStep)
      .flat()
      .map(({ key }) => key)
  );
  const isManaged = ({ key }: { key: string }) => managedKeys.has(key);
  const unlabeled = [...managedKeys]
    .filter((key) => !labeledKeys.has(key))
    .map((key) => ({ key, label: key }));

  return {
    dataset: labelsByStep.dataset.filter(isManaged),
    additional: [...labelsByStep.additional.filter(isManaged), ...unlabeled],
    mapping: labelsByStep.mapping.filter(isManaged),
  };
};

/**
 * Values read the same as the option picked in the form. A field definition's value reads as
 * its option's label, or as the value itself when no option has a label for it.
 */
const getValueLabelGetters = (
  format: DatasetFormatFormValue
): Partial<Record<string, (value: string) => string>> => ({
  ...Object.fromEntries(
    getCsvTsvFieldDefinitions(format).map((definition) => [
      definition.id,
      (value: string) => getFieldValueLabel(definition, value),
    ])
  ),
  format: getFormatDisplayLabel,
  partition_detection: getPartitionDetectionDisplayLabel,
  error_mode: getErrorModeDisplayLabel,
  schema_resolution: getSchemaResolutionDisplayLabel,
});

const formatBoolean = (value: boolean): string =>
  value ? createDatasetWizardStrings.trueLabel : createDatasetWizardStrings.falseLabel;

const CONTROL_CHARACTER_SEQUENCES: Readonly<Record<string, string>> = {
  '\t': '\\t',
  '\n': '\\n',
  '\r': '\\r',
};

/** Shows the characters themselves rather than their effect, so a tab reads `\t` and spaces stay visible. */
const formatText = (value: string): string => {
  const escaped = value.replace(/[\t\n\r]/g, (character) => CONTROL_CHARACTER_SEQUENCES[character]);
  return escaped.trim() === escaped ? escaped : `"${escaped}"`;
};

const CSV_CHARACTER_KEYS: readonly string[] = ['delimiter', 'quote', 'escape'];

const formatString = (format: DatasetFormatFormValue, key: string, value: string): string => {
  const character = CSV_CHARACTER_KEYS.includes(key) ? decodeCsvCharacterSequence(value) : value;
  const label = getValueLabelGetters(format)[key]?.(character) ?? character;
  return label === character ? formatText(character) : label;
};

const formatValue = (format: DatasetFormatFormValue, key: string, value: SettingValue): string => {
  if (typeof value === 'boolean') return formatBoolean(value);
  if (Array.isArray(value)) return value.map(formatText).join(', ');
  if (typeof value === 'string') return formatString(format, key, value);
  return String(value);
};

/**
 * Review rows for the managed settings the request payload carries, grouped by step.
 * Settings left unset are omitted, since Elasticsearch decides them.
 */
export const getSettingsReviewItems = (
  settings: DatasetSettings | undefined
): Record<ReviewStep, ReviewItem[]> => {
  const applied = settings ?? {};
  const format = applied.format ?? '';
  const reviewedSettingsByStep = getReviewedSettingsByStep(format);
  const settingValues = new Map<string, SettingValue | undefined>(Object.entries(applied));
  const toItems = (labels: ReadonlyArray<{ key: string; label: string }>) =>
    labels.flatMap<ReviewItem>(({ key, label }) => {
      const value = settingValues.get(key);
      if (value === undefined) return [];
      return [
        {
          key,
          label,
          value: formatValue(format, key, value),
          // Format is a required choice, so it is neither a default nor an override.
          ...(key === 'format' ? {} : { origin: 'custom' as const }),
        },
      ];
    });

  return {
    dataset: toItems(reviewedSettingsByStep.dataset),
    additional: toItems(reviewedSettingsByStep.additional),
    mapping: toItems(reviewedSettingsByStep.mapping),
  };
};
