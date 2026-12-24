/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { normalizeFieldsToJsonSchema } from '@kbn/workflows/spec/lib/field_conversion';
import type { JsonModelSchemaType } from '@kbn/workflows/spec/schema/common/json_model_schema';
import type { JsonSchema } from '@kbn/workflows/spec/schema/common/json_model_shape_schema';
import type { FormUiWidget } from '@kbn/workflows/spec/schema/triggers/form_trigger_schema';
import {
  applyTypeChange,
  createEmptySchemaProperty,
  firstUnusedName,
  schemaPropertiesToJsonSchema,
  schemaToProperties,
} from './schema_property_model';
import type { FormAnswerType, SchemaPropertyField, SchemaPropertyType } from './types';

/** A form definition: the questions (`schema`) and how they are laid out (`ui`). */
export interface FormDefinition {
  readonly schema: JsonModelSchemaType | undefined;
  readonly ui: Record<string, unknown> | undefined;
}

export const FORM_ANSWER_TYPES: readonly FormAnswerType[] = [
  'short_text',
  'long_text',
  'number',
  'yes_no',
  'single_choice',
  'multiple_choice',
  'date',
  'group',
  'list',
];

/** True when `value` names one of the answer types. */
export const isFormAnswerType = (value: string): value is FormAnswerType =>
  FORM_ANSWER_TYPES.some((answer) => answer === value);

/** Questions that live inside a group or a list are plain: one level only. */
export const NESTED_FORM_ANSWER_TYPES: readonly FormAnswerType[] = [
  'short_text',
  'number',
  'yes_no',
  'single_choice',
  'date',
];

/** In `ui:order`, the place of the questions it does not name. */
const UI_ORDER_WILDCARD = '*';
const WIDGET_KEY = 'ui:widget';
/** The widget the renderer uses for a single choice when `ui` names none; `radio` is the other one. */
const RADIO_WIDGET = 'radio' satisfies FormUiWidget;
/** The widgets the builder writes for an answer type. Every other answer type writes none (the renderer's default). */
const ANSWER_WIDGET: Partial<Record<FormAnswerType, FormUiWidget>> = {
  long_text: 'textarea',
  yes_no: 'toggle',
};
const BASE_TYPE: Record<FormAnswerType, SchemaPropertyType> = {
  short_text: 'string',
  long_text: 'string',
  single_choice: 'string',
  number: 'number',
  yes_no: 'boolean',
  date: 'date',
  group: 'object',
  list: 'array',
  multiple_choice: 'array',
};
const SEED_CHOICES: readonly string[] = ['Option 1', 'Option 2'];

const isChoice = (answer: FormAnswerType): boolean =>
  answer === 'single_choice' || answer === 'multiple_choice';

/** The answer type a field reads as, when nothing chose one. */
const deriveAnswerType = (field: SchemaPropertyField): FormAnswerType => {
  switch (field.type) {
    case 'date':
    case 'number':
      return field.type;
    case 'boolean':
      return 'yes_no';
    case 'object':
      return 'group';
    case 'array':
      return field.itemType === 'object' ? 'list' : 'multiple_choice';
    default:
      if (field.allowedValues.length > 0 && !field.allowOtherValues) return 'single_choice';
      return field.ui?.[WIDGET_KEY] === ANSWER_WIDGET.long_text ? 'long_text' : 'short_text';
  }
};

export const answerTypeOf = (field: SchemaPropertyField): FormAnswerType =>
  field.answer ?? deriveAnswerType(field);

/** `ui` without a `ui:widget`, plus `widget` when there is one; undefined when nothing is left. */
const withWidget = (
  ui: SchemaPropertyField['ui'],
  widget: string | undefined
): SchemaPropertyField['ui'] => {
  const rest = Object.fromEntries(Object.entries(ui ?? {}).filter(([key]) => key !== WIDGET_KEY));
  const next = widget === undefined ? rest : { ...rest, [WIDGET_KEY]: widget };
  return Object.keys(next).length > 0 ? next : undefined;
};

/** Show a single choice as radio buttons (true) or as the default dropdown (false). */
export const withRadioChoices = (
  field: SchemaPropertyField,
  radio: boolean
): SchemaPropertyField => ({
  ...field,
  ui: withWidget(field.ui, radio ? RADIO_WIDGET : undefined),
});

export const showsRadioChoices = (field: SchemaPropertyField): boolean =>
  field.ui?.[WIDGET_KEY] === RADIO_WIDGET;

/** Change what a question asks for: its shape and widget follow, what still applies stays. */
export const applyAnswerType = (
  field: SchemaPropertyField,
  answer: FormAnswerType
): SchemaPropertyField => {
  const previous = answerTypeOf(field);
  if (previous === answer) return field;

  const baseType = BASE_TYPE[answer];
  const wasChoice = isChoice(previous);
  // Whether an answer is required does not depend on its type, though `applyTypeChange` clears it.
  let next: SchemaPropertyField = {
    ...(baseType === field.type ? field : applyTypeChange(field, baseType)),
    required: field.required,
  };
  if (wasChoice || isChoice(answer)) {
    next = {
      ...next,
      hasDefault: false,
      defaultValue: '',
      allowedValues: [],
      allowOtherValues: false,
    };
  }
  if (isChoice(answer)) {
    next = { ...next, allowedValues: wasChoice ? field.allowedValues : [...SEED_CHOICES] };
  }
  if (baseType === 'array') {
    next = {
      ...next,
      itemType: answer === 'list' ? 'object' : 'string',
      itemSchema: undefined,
      itemProperties: answer === 'list' ? (field.itemProperties ?? []) : undefined,
    };
  }
  return { ...next, answer, ui: withWidget(field.ui, ANSWER_WIDGET[answer]) };
};

export const createEmptyQuestion = (
  overrides: Partial<SchemaPropertyField> = {}
): SchemaPropertyField => createEmptySchemaProperty({ answer: 'short_text', ...overrides });

/** The snake_case name a label gives a question: `Which host?` becomes `which_host`. */
export const nameFromLabel = (label: string): string =>
  label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^(\d)/, '_$1');

/** The name for a label that no sibling has: `Which host?` is `which_host`, then `which_host_1`. */
export const uniqueNameFromLabel = (label: string, taken: readonly string[]): string => {
  const base = nameFromLabel(label);
  if (!base || !taken.some((name) => name.trim() === base)) return base;
  return firstUnusedName(`${base}_`, taken);
};

const ROOT_KEYWORDS: ReadonlySet<string> = new Set(['type', 'properties', 'required']);
const LEAF_KEYWORDS: ReadonlySet<string> = new Set([
  'type',
  'title',
  'description',
  'default',
  'enum',
  'format',
]);
const CONTAINER_KEYWORDS: ReadonlySet<string> = new Set([
  'type',
  'title',
  'description',
  'default',
  'properties',
  'required',
  'items',
]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const keywordsIn = (node: Record<string, unknown>, allowed: ReadonlySet<string>): boolean =>
  Object.keys(node).every((keyword) => allowed.has(keyword));

/** A scalar question: a type the builder writes as it is read, with no keyword it would drop. */
const isScalarQuestion = (node: JsonSchema): boolean => {
  if (!keywordsIn(node, LEAF_KEYWORDS)) return false;
  if (node.format !== undefined && !(node.format === 'date' && node.type === 'string'))
    return false;
  return node.type === 'string' || node.type === 'number' || node.type === 'boolean';
};

/** A column of a group or a list: a scalar question, nothing deeper. */
const isColumn = (node: unknown): boolean => isRecord(node) && isScalarQuestion(node as JsonSchema);

const isGroupOrList = (node: JsonSchema): boolean => {
  if (!keywordsIn(node, CONTAINER_KEYWORDS)) return false;
  const columnsOf = (shape: Record<string, unknown>): boolean =>
    Object.values((shape.properties as Record<string, unknown> | undefined) ?? {}).every(isColumn);
  if (node.type === 'object') return columnsOf(node);
  if (node.type !== 'array' || Array.isArray(node.items) || !isRecord(node.items)) return false;
  if (node.items.type === 'object')
    return keywordsIn(node.items, ROOT_KEYWORDS) && columnsOf(node.items);
  // Multiple choice: the items are strings, with or without the choices.
  return keywordsIn(node.items, new Set(['type', 'enum'])) && node.items.type === 'string';
};

const isQuestion = (node: unknown): boolean => {
  if (!isRecord(node)) return false;
  const question = node as JsonSchema;
  return isScalarQuestion(question) || isGroupOrList(question);
};

const isEmptyObjectSchema = (inputs: unknown): boolean =>
  isRecord(inputs) &&
  Object.entries(inputs).every(([key, value]) => key === 'type' && value === 'object');

/**
 * True when the form builder can edit the definition and write it back as read: every
 * question is one of the answer types, one level deep, and `ui` holds only per-question entries
 * plus the `ui:order` and `ui:submitButtonOptions` the builder keeps.
 */
export const isFormEditable = (inputs: unknown, ui: unknown): boolean => {
  if (ui !== undefined && !isRecord(ui)) return false;
  if (inputs == null) return true;
  const schema = normalizeFieldsToJsonSchema(inputs);
  // No `properties` to read is no questions only for an empty root: any other keyword, or a
  // value that is no object, would be lost when the first question is added.
  if (!schema) return isEmptyObjectSchema(inputs);
  if (!keywordsIn(schema as Record<string, unknown>, ROOT_KEYWORDS)) return false;
  if (!Object.values(schema.properties ?? {}).every(isQuestion)) return false;
  // A question called like the wildcard would be ambiguous in `ui:order`.
  if (Object.hasOwn(schema.properties ?? {}, UI_ORDER_WILDCARD)) return false;
  return Object.entries(ui ?? {}).every(
    ([key, value]) => key === 'ui:order' || key === 'ui:submitButtonOptions' || isRecord(value)
  );
};

/** The fields in the order `ui:order` gives; `*` stands for the fields it does not name, which come last without it. */
const applyUiOrder = (fields: SchemaPropertyField[], order: unknown): SchemaPropertyField[] => {
  if (!Array.isArray(order)) return fields;
  const byName = new Map(fields.map((field) => [field.name, field]));
  const listed = order.filter(
    (name): name is string =>
      typeof name === 'string' && (name === UI_ORDER_WILDCARD || byName.has(name))
  );
  const rest = fields.filter((field) => !listed.includes(field.name));
  const places = new Set(
    listed.includes(UI_ORDER_WILDCARD) ? listed : [...listed, UI_ORDER_WILDCARD]
  );
  return [...places].flatMap((name) =>
    name === UI_ORDER_WILDCARD ? rest : (byName.get(name) ?? [])
  );
};

/** The questions of a form definition, or `'unsupported'` for a shape the builder would change when saving. */
export const definitionToForm = (
  inputs: unknown,
  ui: unknown
): SchemaPropertyField[] | 'unsupported' => {
  if (!isFormEditable(inputs, ui)) return 'unsupported';
  const schema = inputs == null ? undefined : normalizeFieldsToJsonSchema(inputs);
  if (!schema) return [];
  const uiByName = isRecord(ui) ? ui : {};
  const fields = schemaToProperties(schema).map((field) => {
    const entry = uiByName[field.name];
    const withUi = isRecord(entry) ? { ...field, ui: entry } : field;
    return { ...withUi, answer: deriveAnswerType(withUi) };
  });
  return applyUiOrder(fields, uiByName['ui:order']);
};

/**
 * The definition a list of questions writes. `ui` keeps what it held, apart from the entries of
 * questions that are gone and an `ui:order` that now follows the questions; no `ui` stays absent.
 */
export const formToDefinition = (
  fields: readonly SchemaPropertyField[],
  previousUi: Record<string, unknown> | undefined
): FormDefinition => {
  const named = fields.filter((field) => field.name.trim());
  if (named.length === 0 && !previousUi) return { schema: undefined, ui: undefined };

  const entries = Object.fromEntries(
    named.flatMap((field) => (field.ui ? [[field.name.trim(), field.ui] as const] : []))
  );
  const kept = Object.fromEntries(
    Object.entries(previousUi ?? {}).filter(([key]) => key === 'ui:submitButtonOptions')
  );
  // An order of no questions orders nothing: it goes with the last question.
  const order = previousUi?.['ui:order'] !== undefined && named.length > 0;
  const ui = {
    ...kept,
    ...(order ? { 'ui:order': named.map((field) => field.name.trim()) } : {}),
    ...entries,
  };
  return {
    schema: named.length === 0 ? undefined : schemaPropertiesToJsonSchema(named),
    ui: Object.keys(ui).length > 0 ? ui : undefined,
  };
};
