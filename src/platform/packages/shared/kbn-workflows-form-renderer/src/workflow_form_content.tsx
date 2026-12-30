/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// The `@rjsf/core` entry also exports `getTestRegistry`, which imports `@rjsf/validator-ajv8`. Ajv
// compiles schemas with `new Function`, so the form imports the component alone.
import type { IChangeEvent } from '@rjsf/core';
import Form from '@rjsf/core/lib/components/Form.js';
import type { ErrorSchema } from '@rjsf/utils';
import React, { useMemo } from 'react';
import type { FieldsZodValidatorOptions } from '@kbn/workflows/spec/lib/build_fields_zod_validator';
import type { FormInputs, FormUi } from '@kbn/workflows/spec/schema/triggers/form_trigger_schema';
import { toActiveInputs, toFormSchema, toFormUiSchema } from './form_schema';
import type { FormContext } from './form_templates';
import { formTemplates } from './form_templates';
import type { WorkflowFormData } from './form_validator';
import { FormValidator } from './form_validator';
import { formWidgets } from './form_widgets';

export interface WorkflowFormProps {
  /** The JSON Schema of the questions: a waitForInput `schema` or a form trigger's `inputs`. */
  schema: FormInputs | undefined;
  /** Layout hints for the form. */
  ui?: FormUi;
  formData: WorkflowFormData;
  onChange: (formData: WorkflowFormData) => void;
  /** Called with the validated values. */
  onSubmit?: (formData: WorkflowFormData) => void;
  /** An author's preview: fields work, but the submit button is disabled. */
  isPreview?: boolean;
  isSubmitting?: boolean;
  /** Per-field errors from the server, to show next to the fields. */
  serverErrors?: ErrorSchema;
  /** The `id` of the `<form>`, so a button outside it (a modal footer) can submit it. */
  formId?: string;
  /** Hides the form's own submit button, for a host that renders its own. */
  hideSubmit?: boolean;
  /**
   * What a `pattern` that RE2 can't compile does. The default `reject` fails every value, as the
   * server does for a public form. A form for signed-in users passes `native`.
   */
  unsupportedPattern?: FieldsZodValidatorOptions['unsupportedPattern'];
}

const ignoreValidationErrors = (): void => {};

/**
 * Draws a form definition. A surface of the main app loads it through `WorkflowForm`
 * (`@kbn/workflows-ui`), which keeps RJSF in its own chunk.
 */
export const WorkflowFormContent = ({
  schema,
  ui,
  formData,
  onChange,
  onSubmit,
  isPreview = false,
  isSubmitting = false,
  serverErrors,
  formId,
  hideSubmit = false,
  unsupportedPattern,
}: WorkflowFormProps) => {
  // The `if`/`then`/`else` rules pick the fields to show. The text key keeps the schema the same
  // object while the picked fields do not change, so RJSF does not rebuild the form on each key.
  const activeSchemaKey = JSON.stringify(toActiveInputs(schema, formData) ?? null);
  const activeSchema = useMemo(
    () => JSON.parse(activeSchemaKey) ?? undefined,
    [activeSchemaKey]
  ) as typeof schema;
  const formSchema = useMemo(() => toFormSchema(activeSchema), [activeSchema]);
  const validator = useMemo(
    () => new FormValidator(schema, { unsupportedPattern }),
    [schema, unsupportedPattern]
  );
  const uiSchema = useMemo(() => {
    const resolved = toFormUiSchema(activeSchema, ui);
    return hideSubmit
      ? {
          ...resolved,
          'ui:submitButtonOptions': { ...resolved['ui:submitButtonOptions'], norender: true },
        }
      : resolved;
  }, [activeSchema, ui, hideSubmit]);
  // RJSF compares any two functions as equal, so a hint that only swaps a widget component (radio
  // for dropdown) would not redraw the form. A form of another layout is a new form.
  const layoutKey = useMemo(() => JSON.stringify(ui ?? null), [ui]);
  const formContext = useMemo<FormContext>(
    () => ({ isSubmitting, isPreview }),
    [isSubmitting, isPreview]
  );

  return (
    <Form
      key={layoutKey}
      id={formId}
      schema={formSchema}
      uiSchema={uiSchema}
      formData={formData}
      validator={validator}
      widgets={formWidgets}
      templates={formTemplates}
      extraErrors={serverErrors}
      onChange={({ formData: changed }: IChangeEvent<WorkflowFormData>) => onChange(changed ?? {})}
      onSubmit={({ formData: submitted }: IChangeEvent<WorkflowFormData>) =>
        onSubmit?.(submitted ?? {})
      }
      // The fields show the errors. Without a handler, RJSF logs each failed check.
      onError={ignoreValidationErrors}
      disabled={isSubmitting}
      formContext={formContext}
      showErrorList={false}
      focusOnFirstError
      noHtml5Validate
      // A `const` choice is an option, not a default: start with nothing selected.
      experimental_defaultFormStateBehavior={{ constAsDefaults: 'never' }}
      omitExtraData
      liveOmit
    />
  );
};
