/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { decodeCsvCharacterSequence, type DatasetSettings } from '../../../../common';
import { getSchemaResolutionDisplayLabel } from '../components/fields/schema_resolution_select';
import { createDatasetWizardStrings } from '../create_dataset_wizard_i18n';
import { getManagedSettingKeys } from '../dataset_form_initial_values';
import { getFormatDisplayLabel } from '../define_step/fields/format_select';
import type { DatasetField } from '../options_step/dataset_field';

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
const getSettingLabelsByStep = (fieldDefinitions: readonly DatasetField[]) =>
  ({
    dataset: [{ key: 'format', label: createDatasetWizardStrings.settingsFormatLabel }],
    additional: [
      ...fieldDefinitions
        .filter(({ displayed }) => displayed)
        .map((definition) => ({
          key: definition.id,
          label: definition.getLabel(),
        })),
    ],
    mapping: [
      { key: 'schema_resolution', label: createDatasetWizardStrings.settingsSchemaResolutionLabel },
    ],
  }) satisfies Record<ReviewStep, ReadonlyArray<{ key: string; label: string }>>;

/**
 * The settings the review lists, grouped by step: those the form manages and displays. Settings
 * it doesn't manage or display are kept in the request but intentionally left out of the review.
 * A displayed setting without a label is listed last in the Additional step under its key.
 */
const getReviewedSettingsByStep = (
  fieldDefinitions: readonly DatasetField[],
  allFieldDefinitions: readonly DatasetField[]
): Record<ReviewStep, ReadonlyArray<{ key: string; label: string }>> => {
  const hiddenKeys = new Set(
    allFieldDefinitions.filter(({ displayed }) => !displayed).map(({ id }) => id)
  );
  const managedKeys = [...getManagedSettingKeys(allFieldDefinitions)].filter(
    (key) => !hiddenKeys.has(key)
  );
  const labelsByStep = getSettingLabelsByStep(fieldDefinitions);
  const labeledKeys = new Set(
    Object.values(labelsByStep)
      .flat()
      .map(({ key }) => key)
  );
  const isManaged = ({ key }: { key: string }) => managedKeys.includes(key);
  const unlabeled = managedKeys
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
  fieldDefinitions: readonly DatasetField[]
): Partial<Record<string, (value: string) => string>> => ({
  ...Object.fromEntries(
    fieldDefinitions.map((definition) => [
      definition.id,
      (value: string) => definition.getValueLabel(value),
    ])
  ),
  format: getFormatDisplayLabel,
  schema_resolution: getSchemaResolutionDisplayLabel,
});

const formatBoolean = (value: boolean): string =>
  value ? createDatasetWizardStrings.trueLabel : createDatasetWizardStrings.falseLabel;

/** Control characters, invisible format characters, and the line and paragraph separators. */
const INVISIBLE_CHARACTERS = /[\p{Cc}\p{Cf}\u2028\u2029]/gu;

const toUnicodeEscape = (character: string): string => {
  const codePoint = character.codePointAt(0) ?? 0;
  const hex = codePoint.toString(16);
  return codePoint > 0xffff ? `\\u{${hex}}` : `\\u${hex.padStart(4, '0')}`;
};

/** Escapes a character JSON's way where it has one, e.g. a tab as `\t`, and as `\uXXXX` otherwise. */
const escapeInvisibleCharacter = (character: string): string => {
  const json = JSON.stringify(character).slice(1, -1);
  return json === character ? toUnicodeEscape(character) : json;
};

/** Writes the characters that wouldn't show on screen as escape sequences. */
const escapeInvisibleCharacters = (value: string): string =>
  value.replace(INVISIBLE_CHARACTERS, escapeInvisibleCharacter);

/**
 * Keeps surrounding spaces visible by quoting the value. For a field that sets
 * `escapeCharacter`, also shows the characters themselves rather than their effect, so a
 * tab reads `\t`.
 */
const formatText = (value: string, definition: DatasetField | undefined): string => {
  const shown = definition?.escapeCharacter ? escapeInvisibleCharacters(value) : value;
  return shown.trim() === shown ? shown : `"${shown}"`;
};

const formatString = (
  fieldDefinitions: readonly DatasetField[],
  definition: DatasetField | undefined,
  key: string,
  value: string
): string => {
  const character = definition?.escapeCharacter ? decodeCsvCharacterSequence(value) : value;
  const label = getValueLabelGetters(fieldDefinitions)[key]?.(character) ?? character;
  return label === character ? formatText(character, definition) : label;
};

const formatValue = (
  fieldDefinitions: readonly DatasetField[],
  key: string,
  value: SettingValue
): string => {
  const definition = fieldDefinitions.find(({ id }) => id === key);
  if (typeof value === 'boolean') return formatBoolean(value);
  if (Array.isArray(value)) return value.map((item) => formatText(item, definition)).join(', ');
  if (typeof value === 'string') return formatString(fieldDefinitions, definition, key, value);
  return String(value);
};

/**
 * Review rows for the managed settings the request payload carries, grouped by step.
 * Settings left unset are omitted, since Elasticsearch decides them.
 */
export const getSettingsReviewItems = (
  settings: DatasetSettings | undefined,
  fieldDefinitions: readonly DatasetField[],
  allFieldDefinitions: readonly DatasetField[]
): Record<ReviewStep, ReviewItem[]> => {
  const applied = settings ?? {};
  const reviewedSettingsByStep = getReviewedSettingsByStep(fieldDefinitions, allFieldDefinitions);
  const settingValues = new Map<string, SettingValue | undefined>(Object.entries(applied));
  const toItems = (labels: ReadonlyArray<{ key: string; label: string }>) =>
    labels.flatMap<ReviewItem>(({ key, label }) => {
      const value = settingValues.get(key);
      if (value === undefined) return [];
      return [
        {
          key,
          label,
          value: formatValue(fieldDefinitions, key, value),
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
