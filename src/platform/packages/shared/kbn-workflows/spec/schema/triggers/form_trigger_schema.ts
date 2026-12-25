/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { lazySchema, z } from '@kbn/zod/v4';

import { TriggerQuotaSchema } from './trigger_quota_schema';
import { JsonModelSchema } from '../common/json_model_schema';

const FORM_TRIGGER_TYPE = 'form';
const FORM_TRIGGER_ID_MAX_LENGTH = 64;
const FORM_TITLE_MAX_LENGTH = 200;
const FORM_DESCRIPTION_MAX_LENGTH = 1000;
export const DEFAULT_FORM_TRIGGER_ID = 'default';

export const FORM_UI_FIELDS_MAX = 100;
export const FORM_UI_TEXT_MAX_LENGTH = 1000;
export const FORM_UI_KEY_MAX_LENGTH = 256;
const FORM_UI_ROWS_MAX = 50;

/** Form inputs: the JSON Schema of the form fields. */
export const FormInputsSchema = JsonModelSchema;
export type FormInputs = z.infer<typeof FormInputsSchema>;

/** The widgets the form ships. The YAML can pick only from this list. */
export const FORM_UI_WIDGETS = [
  'text',
  'textarea',
  'email',
  'uri',
  'date',
  'datetime',
  'time',
  'updown',
  'range',
  'radio',
  'select',
  'checkbox',
  'checkboxes',
  'toggle',
  'hidden',
  'file',
] as const;
export type FormUiWidget = (typeof FORM_UI_WIDGETS)[number];

/**
 * Hints for one field: a bounded subset of the RJSF `uiSchema`. All text renders as plain text.
 * The label and the hint under the field come from the field's `title` and `description`.
 */
export const FormUiFieldSchema = lazySchema(() => {
  const formUiText = z.string().max(FORM_UI_TEXT_MAX_LENGTH);
  return z
    .object({
      'ui:widget': z.enum(FORM_UI_WIDGETS).optional(),
      'ui:help': formUiText.optional(),
      'ui:placeholder': formUiText.optional(),
      'ui:autofocus': z.boolean().optional(),
      'ui:options': z
        .object({
          rows: z.number().int().min(1).max(FORM_UI_ROWS_MAX).optional(),
          inline: z.boolean().optional(),
        })
        .strict()
        .optional(),
    })
    .strict();
});
export type FormUiField = z.infer<typeof FormUiFieldSchema>;

/**
 * Form layout of a form: a bounded subset of the RJSF `uiSchema`. Every key other than
 * `ui:order` and `ui:submitButtonOptions` names a root field. Custom fields, templates, and
 * markdown are not accepted.
 */
export const FormUiSchema = lazySchema(() =>
  z
    .object({
      'ui:order': z
        .array(z.string().max(FORM_UI_KEY_MAX_LENGTH))
        .max(FORM_UI_FIELDS_MAX)
        .optional(),
      'ui:submitButtonOptions': z
        .object({ submitText: z.string().max(FORM_TITLE_MAX_LENGTH).optional() })
        .strict()
        .optional(),
    })
    .catchall(FormUiFieldSchema)
    .refine((ui) => Object.keys(ui).length <= FORM_UI_FIELDS_MAX + 2, {
      message: `ui can describe at most ${FORM_UI_FIELDS_MAX} fields`,
    })
    .refine((ui) => Object.keys(ui).every((key) => key.length <= FORM_UI_KEY_MAX_LENGTH), {
      message: `ui field names can have at most ${FORM_UI_KEY_MAX_LENGTH} characters`,
    })
);
export type FormUi = z.infer<typeof FormUiSchema>;

export const FORM_TRIGGER_ID_ERROR =
  'Form id must start with a lowercase letter or digit and contain only lowercase letters, digits, "-" and "_"';
export const MULTIPLE_FORM_TRIGGERS_ERROR = 'A workflow can define at most one form trigger';

/**
 * Runs a workflow from a hosted form built from `inputs`. Steps read the submitted values as
 * `form.inputs.*`, apart from `inputs.*`, because form visitors are not trusted.
 * The access level, URL secret, and run identity live on the form saved object, not in the YAML.
 */
export const FormTriggerSchema = lazySchema(() =>
  z.object({
    type: z.literal(FORM_TRIGGER_TYPE),
    quota: TriggerQuotaSchema.optional(),
    /** Stable form id. Room for several forms per workflow later. Parsing sets `default` when omitted. */
    id: z
      .string()
      .max(FORM_TRIGGER_ID_MAX_LENGTH)
      .regex(/^[a-z0-9][a-z0-9_-]*$/, FORM_TRIGGER_ID_ERROR)
      .default(DEFAULT_FORM_TRIGGER_ID),
    title: z.string().trim().min(1).max(FORM_TITLE_MAX_LENGTH),
    description: z.string().max(FORM_DESCRIPTION_MAX_LENGTH).optional(),
    inputs: FormInputsSchema.optional(),
    /** Layout hints for the form. See `FormUiSchema`. */
    ui: FormUiSchema.optional(),
  })
);
export type FormTrigger = z.infer<typeof FormTriggerSchema>;

export const isFormTrigger = (trigger: { type?: string }): trigger is FormTrigger =>
  trigger.type === FORM_TRIGGER_TYPE;

/** Returns the form trigger `id`, or `default` for a definition that was not parsed with it. */
export const getFormTriggerId = (trigger: Pick<FormTrigger, 'id'>): string =>
  trigger.id ?? DEFAULT_FORM_TRIGGER_ID;

/** At most one form trigger per workflow. Use in `superRefine` on the `triggers` array. */
export const validateFormTriggers = (triggers: readonly unknown[], ctx: z.RefinementCtx): void => {
  let seenFormTrigger = false;
  triggers.forEach((trigger, index) => {
    if ((trigger as { type?: unknown } | null)?.type !== FORM_TRIGGER_TYPE) {
      return;
    }
    if (seenFormTrigger) {
      ctx.addIssue({ code: 'custom', message: MULTIPLE_FORM_TRIGGERS_ERROR, path: [index] });
    }
    seenFormTrigger = true;
  });
};
