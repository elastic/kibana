/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export type DatasetWizardStepId = 'dataset' | 'settings' | 'mapping' | 'review';

export interface DatasetWizardContent {
  isValid?: boolean;
  validate: () => Promise<boolean>;
}

export interface FieldOptionDefinition {
  /** Names the option in message ids and test subjects when its value is not suited to them. */
  readonly id?: string;
  readonly value: string;
  /** Omitted when the value itself is displayed; such values are not translated. */
  readonly label?: string;
  readonly description?: string;
}

/** Type of the value the field contributes to the dataset settings. */
export type FieldValueType = 'string' | 'boolean' | 'number' | 'stringList';

/** Settings section a field is rendered in. */
export type FieldSet = 'common' | 'advanced';

/**
 * Holds while another field has the given value, one of the given values, or any value but the
 * given one. An empty value matches `equals` or `oneOf` only when they list it.
 */
export type FieldCondition =
  | { readonly field: string; readonly equals: string }
  | { readonly field: string; readonly oneOf: readonly string[] }
  | { readonly field: string; readonly notEquals: string };

/** Constraints on a field's value, checked as the form validates it. */
export interface FieldValidation {
  /** Bounds of a number field. */
  readonly min?: number;
  readonly max?: number;
  /** Increment of a number field's input; a step of 1 limits it to whole numbers. */
  readonly step?: number;
  /**
   * Whether a value must be entered while the field is shown: always, or only while the condition
   * holds. Defaults to false.
   */
  readonly required?: boolean | FieldCondition;
  /** Ids of the fields whose rules depend on this field; they are revalidated when it changes. */
  readonly field_dependencies?: readonly string[];
}

export interface FieldDefinition {
  readonly id: string;
  readonly valueType: FieldValueType;
  /**
   * Whether the form and the review show the field; defaults to true. A field that is not displayed
   * still keeps the value a loaded dataset has, so saving the dataset does not drop it.
   */
  readonly displayed?: boolean;
  /** Section a displayed field is rendered in. */
  readonly fieldSet?: FieldSet;
  /** Defaults to the field id. */
  readonly label?: string;
  /** Describes the default value; omitted for fields without one. */
  readonly helpText?: string;
  /** Shown in a tooltip beside the label; omitted for fields without one. */
  readonly infoText?: string;
  readonly placeholder?: string;
  readonly defaultValue?: string;
  /** Default values of a `stringList` field. */
  readonly defaultValues?: readonly string[];
  /** Omitted for fields that are always shown. Hidden fields are not validated or sent. */
  readonly visibleWhen?: FieldCondition;
  readonly maxLength?: number;
  readonly validation?: FieldValidation;
  readonly options?: readonly FieldOptionDefinition[];
  /** Whether a string field only accepts its options rather than also custom values. */
  readonly restrictToOptions?: boolean;
  /** Whether surrounding whitespace is removed from a custom value; defaults to true. */
  readonly trim?: boolean;
  /**
   * Whether the value is a single character, such as a delimiter, which Elasticsearch reads `\t` and
   * `\\` sequences in. The form and the review show invisible characters that aren't an option's
   * value as escape sequences.
   */
  readonly escapeCharacter?: boolean;
}
