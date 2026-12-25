/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

import {
  getFieldComboBoxValidityFlag,
  getFieldListValueFormName,
  getFieldValueFormName,
  type FieldComboBoxValidityFlag,
} from '../create_dataset_form_state';
import type {
  FieldDefinition,
  FieldOptionDefinition,
  FieldSet,
  FieldValueType,
  FieldVisibilityCondition,
} from '../types';
import type { FieldValidatorKey } from './field_validation_rules';

const FIELD_MESSAGE_ID_PREFIX = 'xpack.dataFederation.createDatasetForm.fields';

const toPascalCase = (id: string): string =>
  id
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join('');

/** Names an option in message ids and test subjects: its id, or else its value. */
export const getFieldOptionKey = ({ id, value }: FieldOptionDefinition): string => id ?? value;

/** An option of a field as a form control shows it. */
export interface DatasetFieldDisplayOption {
  readonly value: string;
  readonly label: string;
  readonly description?: string;
  readonly 'data-test-subj': string;
}

/** A dataset setting field built from its definition, with the text, test subjects and form bindings derived from it. */
export class DatasetField implements FieldDefinition {
  public readonly id: string;
  public readonly valueType: FieldValueType;
  public readonly displayed: boolean;
  public readonly fieldSet?: FieldSet;
  public readonly label?: string;
  public readonly helpText?: string;
  public readonly infoText?: string;
  public readonly placeholder?: string;
  public readonly defaultValue?: string;
  public readonly defaultValues?: readonly string[];
  public readonly visibleWhen?: FieldVisibilityCondition;
  public readonly required?: boolean;
  public readonly maxLength?: number;
  public readonly min?: number;
  public readonly max?: number;
  public readonly step?: number;
  public readonly validator?: FieldValidatorKey;
  public readonly options?: readonly FieldOptionDefinition[];
  public readonly restrictToOptions?: boolean;
  public readonly trim?: boolean;
  public readonly escapeCharacter?: boolean;

  constructor(definition: FieldDefinition) {
    this.id = definition.id;
    this.valueType = definition.valueType;
    this.displayed = definition.displayed ?? true;
    this.fieldSet = definition.fieldSet;
    this.label = definition.label;
    this.helpText = definition.helpText;
    this.infoText = definition.infoText;
    this.placeholder = definition.placeholder;
    this.defaultValue = definition.defaultValue;
    this.defaultValues = definition.defaultValues;
    this.visibleWhen = definition.visibleWhen;
    this.required = definition.required;
    this.maxLength = definition.maxLength;
    this.min = definition.min;
    this.max = definition.max;
    this.step = definition.step;
    this.validator = definition.validator;
    this.options = definition.options;
    this.restrictToOptions = definition.restrictToOptions;
    this.trim = definition.trim;
    this.escapeCharacter = definition.escapeCharacter;
  }

  /** Test subject for the field's input, e.g. `trim_spaces` becomes `createDatasetSettingsTrimSpaces`. */
  public getTestSubj(): string {
    return `createDatasetSettings${toPascalCase(this.id)}`;
  }

  /** Form field the field binds to, e.g. `column_prefix` binds to `settings.fieldValues.column_prefix`. */
  public getFormName(): `settings.fieldValues.${string}` {
    return getFieldValueFormName(this.id);
  }

  /** Form field a `stringList` field binds to, e.g. `settings.fieldListValues.file_exclusions`. */
  public getListFormName(): `settings.fieldListValues.${string}` {
    return getFieldListValueFormName(this.id);
  }

  /**
   * Form field and combo box validity flag the field binds to, e.g. `trim_spaces` binds to
   * `settings.fieldValues.trim_spaces` and `comboBoxValidity.trim_spaces`.
   */
  public getFormBinding(): {
    name: `settings.fieldValues.${string}`;
    flag: FieldComboBoxValidityFlag;
  } {
    return { name: this.getFormName(), flag: getFieldComboBoxValidityFlag(this.id) };
  }

  /** Message id for a piece of the field's content, e.g. `label` or `options.true.label`. */
  public getMessageId(contentKey: string): string {
    return `${FIELD_MESSAGE_ID_PREFIX}.${this.id}.${contentKey}`;
  }

  /** The field's label, or its id when it has none. */
  public getLabel(): string {
    return this.label === undefined ? this.id : this.translate('label', this.label);
  }

  public getInfoText(): string | undefined {
    return this.infoText === undefined ? undefined : this.translate('infoText', this.infoText);
  }

  public getPlaceholder(): string {
    return this.placeholder ? this.translate('placeholder', this.placeholder) : '';
  }

  /** Test subject for an option of the field, e.g. `createDatasetSettingsDelimiterOption-tab`. */
  public getOptionTestSubj(option: FieldOptionDefinition): string {
    return `${this.getTestSubj()}Option-${getFieldOptionKey(option)}`;
  }

  public getOptionLabel(option: FieldOptionDefinition): string {
    return option.label === undefined
      ? option.value
      : this.translate(`options.${getFieldOptionKey(option)}.label`, option.label);
  }

  public getOptionDescription(option: FieldOptionDefinition): string | undefined {
    return option.description
      ? this.translate(`options.${getFieldOptionKey(option)}.description`, option.description)
      : undefined;
  }

  /** The field's options with their translated text and test subjects. */
  public getDisplayOptions(): DatasetFieldDisplayOption[] {
    return (this.options ?? []).map((option) => ({
      value: option.value,
      label: this.getOptionLabel(option),
      description: this.getOptionDescription(option),
      'data-test-subj': this.getOptionTestSubj(option),
    }));
  }

  /** Label of the option with the given value, or the value itself when no option matches. */
  public getValueLabel(value: string): string {
    const option = this.options?.find((candidate) => candidate.value === value);
    return option ? this.getOptionLabel(option) : value;
  }

  private translate(contentKey: string, defaultMessage: string): string {
    return i18n.translate(this.getMessageId(contentKey), { defaultMessage });
  }
}
