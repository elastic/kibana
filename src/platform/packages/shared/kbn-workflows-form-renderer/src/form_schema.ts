/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { RJSFSchema, UiSchema, Widget } from '@rjsf/utils';
import type { JSONSchema7, JSONSchema7Definition } from 'json-schema';
import { i18n } from '@kbn/i18n';
import { mergeKibanaBuiltinWorkflowInputDefinitionsIntoRootSchema } from '@kbn/workflows/spec/builtin_workflow_input_definitions';
import {
  getConditionalRules,
  hasConditionalRules,
  mergeSchemas,
  resolveConditionalSchema,
} from '@kbn/workflows/spec/lib/conditional_inputs';
import { WORKFLOW_FORM_FILE_FORMAT } from '@kbn/workflows/common/forms';
import { resolveRef } from '@kbn/workflows/spec/lib/field_conversion';
import type {
  FormInputs,
  FormUi,
  FormUiWidget,
} from '@kbn/workflows/spec/schema/triggers/form_trigger_schema';
import {
  CheckboxesWidget,
  CheckboxWidget,
  DateTimeWidget,
  DateWidget,
  EmailWidget,
  FileWidget,
  HiddenWidget,
  JsonObjectField,
  PasswordWidget,
  RadioWidget,
  RangeWidget,
  SelectWidget,
  TextareaWidget,
  TextWidget,
  TimeWidget,
  ToggleWidget,
  UpDownWidget,
  UrlWidget,
} from './form_widgets';

type FieldSchemas = Record<string, JSONSchema7>;

/** The component for each `ui:widget` name a form YAML can use. */
/** The `ui:options` of a list that the list templates read. */
export interface FormListOptions {
  /** The fewest items the list keeps. An item cannot be removed below it. */
  minItems: number;
  /** True when each item is a group of fields, not a single control. */
  objectItems: boolean;
}

const WIDGETS_BY_NAME: Record<FormUiWidget, Widget> = {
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
  file: FileWidget,
};

/** The widget for each string `format` that has its own input. Any other format is a text input. */
const WIDGETS_BY_FORMAT: Record<string, Widget> = {
  email: EmailWidget,
  uri: UrlWidget,
  date: DateWidget,
  'date-time': DateTimeWidget,
  time: TimeWidget,
  [WORKFLOW_FORM_FILE_FORMAT]: FileWidget,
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

// `format` is the only signal, so a nullable password (`type: ['string', 'null']`) stays masked.
const isPassword = (schema: JSONSchema7): boolean => schema.format === 'password';

const defaultWidgetFor = (schema: JSONSchema7): Widget | undefined => {
  // A password stays masked, also when it lists its allowed values.
  if (isPassword(schema)) {
    return PasswordWidget;
  }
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

type RootSchema = Parameters<typeof resolveRef>[1];

/**
 * How many schemas the ref inlining visits before it leaves the rest as refs. A schema whose refs
 * fan out (A holds two Bs, each B two Cs...) grows with every level, so an author's input cannot
 * make the page do unbounded work: RJSF still resolves a ref that stays when it renders it.
 */
const MAX_INLINED_SCHEMAS = 5000;

/**
 * Puts the schema of each `$ref` in place of the ref, in fields, list items, and map values, so
 * the widget checks below see the `type` and `format`. Keys next to the ref, such as `title`,
 * win. A ref that points back to itself stays a ref: RJSF resolves it when it renders.
 */
const inlineRefs = (
  field: JSONSchema7,
  root: RootSchema,
  seen: ReadonlySet<string>,
  budget: { remaining: number }
): JSONSchema7 => {
  budget.remaining -= 1;
  const { $ref: ref, ...siblings } = field;
  if (ref !== undefined && !seen.has(ref) && budget.remaining > 0) {
    const target = resolveRef(ref, root);
    if (target) {
      // A branch that extends a referenced object keeps the definition's fields.
      const merged = mergeSchemas({ ...target }, siblings) as JSONSchema7;
      return inlineRefs(merged, root, new Set([...seen, ref]), budget);
    }
  }
  const { properties, items, additionalProperties } = field;
  const inline = (child: JSONSchema7Definition): JSONSchema7Definition =>
    isSchemaObject(child) ? inlineRefs(child, root, seen, budget) : child;
  return {
    ...field,
    ...(properties
      ? {
          properties: Object.fromEntries(
            Object.entries(properties).map(([name, child]) => [name, inline(child)])
          ),
        }
      : {}),
    ...(Array.isArray(items)
      ? { items: items.map(inline) }
      : items
        ? { items: inline(items) }
        : {}),
    ...(isSchemaObject(additionalProperties)
      ? { additionalProperties: inline(additionalProperties) }
      : {}),
  };
};

const withInlineRefs = (inputs: FormInputs | undefined): FormInputs | undefined =>
  inputs &&
  (inlineRefs(inputs as JSONSchema7, inputs as RootSchema, new Set(), {
    remaining: MAX_INLINED_SCHEMAS,
  }) as FormInputs);

/** Titles the fields inside a field: an object's properties and a list's item fields. */
const toFormField = (field: JSONSchema7): JSONSchema7 => {
  const { items, properties, default: defaultValue, ...rest } = field;
  return {
    ...rest,
    // The form does not show a password default. The run still applies it.
    ...(defaultValue !== undefined && !isPassword(field) ? { default: defaultValue } : {}),
    ...(properties ? { properties: toFormFields(properties) } : {}),
    ...(Array.isArray(items)
      ? { items: items.map((item) => (isSchemaObject(item) ? toFormField(item) : item)) }
      : isSchemaObject(items as JSONSchema7Definition)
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
 * The field order of inputs with `if`/`then`/`else` rules: the root fields, with the fields of
 * each rule's branches right after the last field that its `if` checks. Without this order, RJSF
 * would add the branch fields at the end of the form.
 */
const conditionalFieldOrder = (inputs: FormInputs): string[] => {
  const order = Object.keys(toFieldSchemas(inputs.properties));
  const branchFields = new Set<string>();
  for (const rule of getConditionalRules(inputs)) {
    const anchors = isSchemaObject(rule.if as JSONSchema7Definition)
      ? Object.keys(toFieldSchemas((rule.if as JSONSchema7).properties))
      : [];
    let at = Math.max(-1, ...anchors.map((name) => order.indexOf(name)));
    at = at < 0 ? order.length : at + 1;
    // After the fields that an earlier rule put after the same field.
    while (at < order.length && branchFields.has(order[at])) {
      at++;
    }
    const added = [rule.then, rule.else]
      .flatMap((branch) => Object.keys(toFieldSchemas(branch?.properties)))
      .filter((name, index, names) => !order.includes(name) && names.indexOf(name) === index);
    added.forEach((name) => branchFields.add(name));
    order.splice(at, 0, ...added);
  }
  return order;
};

/**
 * The inputs that the form shows for these values: the `if`/`then`/`else` rules are applied, so
 * the fields of the active branches show and the others hide. The form validator still checks
 * the values against the whole inputs, the same as the server.
 */
export const toActiveInputs = (
  inputs: FormInputs | undefined,
  values: unknown
): FormInputs | undefined => {
  if (!inputs || !hasConditionalRules(inputs)) {
    return inputs;
  }
  const resolved = resolveConditionalSchema(inputs, values);
  const fields = toFieldSchemas(resolved.properties);
  const properties = Object.fromEntries(
    conditionalFieldOrder(inputs)
      .filter((name) => Object.hasOwn(fields, name))
      .map((name) => [name, fields[name]])
  );
  return { ...resolved, properties } as FormInputs;
};

/**
 * The schema RJSF renders: the form inputs, where a field without a `title` gets its name in
 * sentence case. RJSF draws a label in the field row, the checkbox, the group title, and the
 * error, so the title goes in the schema once.
 */
export const toFormSchema = (inputs: FormInputs | undefined): RJSFSchema => {
  const { properties, ...rest } = withInlineRefs(inputs) ?? {};
  // RJSF resolves a `$ref` from the schema root, so the root carries the built-in definitions.
  return mergeKibanaBuiltinWorkflowInputDefinitionsIntoRootSchema({
    type: 'object',
    ...rest,
    properties: toFormFields(properties),
  }) as RJSFSchema;
};

/** Resolves the widget component of one field, and of the fields in an object or a list item. */
const withFieldWidgets = (field: JSONSchema7, fieldUi: UiSchema): UiSchema => {
  const named = fieldUi['ui:widget'] as FormUiWidget | undefined;
  if (named) {
    return { ...fieldUi, 'ui:widget': WIDGETS_BY_NAME[named] };
  }
  if (isChoiceList(field)) {
    return { ...fieldUi, 'ui:widget': CheckboxesWidget };
  }
  const { properties } = field;
  // The validator keeps the keys of a map only when `additionalProperties` allows them.
  const hasFields = Object.keys(properties ?? {}).length > 0;
  if (field.type === 'object' && !hasFields && field.additionalProperties) {
    return { ...fieldUi, 'ui:field': JsonObjectField };
  }
  if (field.type === 'object' && properties && hasFields) {
    const nested: UiSchema = { ...fieldUi };
    for (const [name, child] of Object.entries(properties)) {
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
    const listOptions: FormListOptions = {
      minItems: field.minItems ?? 0,
      objectItems: (items as JSONSchema7).type === 'object',
    };
    return {
      ...fieldUi,
      'ui:options': { ...(fieldUi['ui:options'] as object | undefined), ...listOptions },
      items: withFieldWidgets(items as JSONSchema7, (fieldUi.items ?? {}) as UiSchema),
    };
  }
  const widget = defaultWidgetFor(field);
  return widget ? { ...fieldUi, 'ui:widget': widget } : fieldUi;
};

/**
 * The `uiSchema` RJSF renders. Every field gets a widget component, not a widget name: RJSF
 * resolves a name with `react-is`, and a component skips that lookup.
 *
 * RJSF rejects a `ui:order` that names an unknown field, so the order keeps only the declared
 * fields. It also gets `*`, so a field missing from the order still shows.
 */
export const toFormUiSchema = (
  inputs: FormInputs | undefined,
  ui: FormUi | undefined
): UiSchema => {
  const fields = toFieldSchemas(withInlineRefs(inputs)?.properties);
  const order = ui?.['ui:order']?.filter((name) => name === '*' || Object.hasOwn(fields, name));
  const resolved: UiSchema = {
    ...ui,
    ...(order ? { 'ui:order': order.includes('*') ? order : [...order, '*'] } : {}),
    'ui:submitButtonOptions': {
      submitText: i18n.translate('workflowsFormRenderer.submit', { defaultMessage: 'Submit' }),
      ...ui?.['ui:submitButtonOptions'],
    },
  };
  for (const [name, field] of Object.entries(fields)) {
    resolved[name] = withFieldWidgets(field, (ui?.[name] ?? {}) as UiSchema);
  }
  return resolved;
};
