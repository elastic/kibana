/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RJSFSchema, UiSchema, Widget } from '@rjsf/utils';
import type { JSONSchema7, JSONSchema7Definition } from 'json-schema';
import { i18n } from '@kbn/i18n';
import { getAllPageInputFields } from '@kbn/workflows/spec/lib/page_inputs';
import type {
  PageInputs,
  PageUi,
  PageUiWidget,
} from '@kbn/workflows/spec/schema/triggers/page_trigger_schema';
import {
  CheckboxesWidget,
  CheckboxWidget,
  DateTimeWidget,
  DateWidget,
  EmailWidget,
  HiddenWidget,
  RadioWidget,
  RangeWidget,
  SelectWidget,
  TextareaWidget,
  TextWidget,
  TimeWidget,
  ToggleWidget,
  UpDownWidget,
  UrlWidget,
} from './page_widgets';

type FieldSchemas = Record<string, JSONSchema7>;

/** The component for each `ui:widget` name a page YAML can use. */
const WIDGETS_BY_NAME: Record<PageUiWidget, Widget> = {
  text: TextWidget,
  textarea: TextareaWidget,
  email: EmailWidget,
  uri: UrlWidget,
  date: DateWidget,
  datetime: DateTimeWidget,
  time: TimeWidget,
  updown: UpDownWidget,
  range: RangeWidget,
  radio: RadioWidget,
  select: SelectWidget,
  checkbox: CheckboxWidget,
  checkboxes: CheckboxesWidget,
  toggle: ToggleWidget,
  hidden: HiddenWidget,
};

/** The widget for each string `format` that has its own input. Any other format is a text input. */
const WIDGETS_BY_FORMAT: Record<string, Widget> = {
  email: EmailWidget,
  uri: UrlWidget,
  date: DateWidget,
  'date-time': DateTimeWidget,
  time: TimeWidget,
};

const isSchemaObject = (schema: JSONSchema7Definition | undefined): schema is JSONSchema7 =>
  typeof schema === 'object' && schema !== null;

const toFieldSchemas = (properties: unknown): FieldSchemas =>
  typeof properties === 'object' && properties !== null ? (properties as FieldSchemas) : {};

const isChoice = (schema: JSONSchema7): boolean =>
  Boolean(schema.enum?.length) ||
  Boolean(
    schema.oneOf?.length &&
    schema.oneOf.every((option) => isSchemaObject(option) && 'const' in option)
  );

const isChoiceList = (schema: JSONSchema7): boolean =>
  schema.type === 'array' &&
  isSchemaObject(schema.items as JSONSchema7Definition) &&
  isChoice(schema.items as JSONSchema7);

const defaultWidgetFor = (schema: JSONSchema7): Widget | undefined => {
  if (isChoice(schema)) {
    return SelectWidget;
  }
  switch (schema.type) {
    case 'boolean':
      return CheckboxWidget;
    case 'number':
    case 'integer':
      return UpDownWidget;
    case 'string':
      return (schema.format && WIDGETS_BY_FORMAT[schema.format]) || TextWidget;
    default:
      return undefined;
  }
};

/** Turns a field name such as `bug_count` or `bugCount` into a label such as "Bug count". */
export const toSentenceCase = (name: string): string => {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[\s_.-]+/)
    .filter(Boolean)
    // Keep an all-caps word such as `URL` or `ID` as it is.
    .map((word) => (word === word.toUpperCase() ? word : word.toLowerCase()));
  const text = words.join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/** Titles the fields inside a field: an object's properties and a list's item fields. */
const toFormField = (field: JSONSchema7): JSONSchema7 => {
  const { items, properties } = field;
  return {
    ...field,
    ...(properties ? { properties: toFormFields(properties) } : {}),
    ...(isSchemaObject(items as JSONSchema7Definition) && !Array.isArray(items)
      ? { items: toFormField(items as JSONSchema7) }
      : {}),
    // RJSF passes the choices to a checkbox group only for a list of unique items.
    ...(isChoiceList(field) ? { uniqueItems: true } : {}),
  };
};

const toFormFields = (properties: unknown): FieldSchemas =>
  Object.fromEntries(
    Object.entries(toFieldSchemas(properties)).map(([name, field]) => [
      name,
      isSchemaObject(field) ? { title: toSentenceCase(name), ...toFormField(field) } : field,
    ])
  );

/**
 * The schema RJSF renders: the page inputs, where a field without a `title` gets its name in
 * sentence case. RJSF draws a label in the field row, the checkbox, the group title, and the
 * error, so the title goes in the schema once.
 */
export const toFormSchema = (inputs: PageInputs | undefined): RJSFSchema => {
  const { properties, allOf, ...rest } = inputs ?? {};
  return {
    type: 'object',
    ...rest,
    properties: toFormFields(properties),
    ...(allOf
      ? {
          allOf: allOf.map((rule) => ({
            ...rule,
            ...(rule.then
              ? { then: { ...rule.then, properties: toFormFields(rule.then.properties) } }
              : {}),
            ...(rule.else
              ? { else: { ...rule.else, properties: toFormFields(rule.else.properties) } }
              : {}),
          })),
        }
      : {}),
  } as RJSFSchema;
};

/** Resolves the widget component of one field, and of the fields in an object or a list item. */
const withFieldWidgets = (field: JSONSchema7, fieldUi: UiSchema): UiSchema => {
  const named = fieldUi['ui:widget'] as PageUiWidget | undefined;
  if (named) {
    return { ...fieldUi, 'ui:widget': WIDGETS_BY_NAME[named] };
  }
  if (isChoiceList(field)) {
    return { ...fieldUi, 'ui:widget': CheckboxesWidget };
  }
  if (field.type === 'object' && field.properties) {
    const nested: UiSchema = { ...fieldUi };
    for (const [name, child] of Object.entries(field.properties)) {
      if (isSchemaObject(child)) {
        nested[name] = withFieldWidgets(child, (fieldUi[name] ?? {}) as UiSchema);
      }
    }
    return nested;
  }
  const { items } = field;
  if (
    field.type === 'array' &&
    isSchemaObject(items as JSONSchema7Definition) &&
    !Array.isArray(items)
  ) {
    return {
      ...fieldUi,
      items: withFieldWidgets(items as JSONSchema7, (fieldUi.items ?? {}) as UiSchema),
    };
  }
  const widget = defaultWidgetFor(field);
  return widget ? { ...fieldUi, 'ui:widget': widget } : fieldUi;
};

/**
 * The field order without a `ui:order`: the root fields, with the fields of each rule's branches
 * right after the last field that its `if` checks. RJSF would add the branch fields at the end.
 */
const defaultFieldOrder = (inputs: PageInputs | undefined): string[] => {
  const order = Object.keys(toFieldSchemas(inputs?.properties));
  const branchFields = new Set<string>();
  for (const rule of inputs?.allOf ?? []) {
    const anchors = isSchemaObject(rule.if as JSONSchema7Definition)
      ? Object.keys(toFieldSchemas((rule.if as JSONSchema7).properties))
      : [];
    let at = Math.max(...anchors.map((name) => order.indexOf(name)), -1);
    at = at < 0 ? order.length : at + 1;
    // After the fields that an earlier rule put after the same field.
    while (at < order.length && branchFields.has(order[at])) {
      at++;
    }
    const added = [rule.then, rule.else]
      .flatMap((branch) =>
        Object.keys(toFieldSchemas((branch as JSONSchema7 | undefined)?.properties))
      )
      .filter((name, index, names) => !order.includes(name) && names.indexOf(name) === index);
    added.forEach((name) => branchFields.add(name));
    order.splice(at, 0, ...added);
  }
  return order;
};

/**
 * The `uiSchema` RJSF renders. Every field gets a widget component, not a widget name: RJSF
 * resolves a name with `react-is`, and a component skips that lookup.
 *
 * RJSF rejects a `ui:order` that names a field the current values hide, so the order keeps only
 * the `activeFields`. It also gets `*`, so a field missing from the order still shows.
 */
export const toFormUiSchema = (
  inputs: PageInputs | undefined,
  ui: PageUi | undefined,
  activeFields: ReadonlySet<string>
): UiSchema => {
  const order = (ui?.['ui:order'] ?? defaultFieldOrder(inputs)).filter(
    (name) => name === '*' || activeFields.has(name)
  );
  const resolved: UiSchema = {
    ...ui,
    'ui:order': order.includes('*') ? order : [...order, '*'],
    'ui:submitButtonOptions': {
      submitText: i18n.translate('workflowsPages.form.submit', { defaultMessage: 'Submit' }),
      ...ui?.['ui:submitButtonOptions'],
    },
  };
  // Also the fields that only a conditional branch declares.
  for (const [name, field] of Object.entries(
    toFieldSchemas(getAllPageInputFields(inputs)?.properties)
  )) {
    resolved[name] = withFieldWidgets(field, (ui?.[name] ?? {}) as UiSchema);
  }
  return resolved;
};
