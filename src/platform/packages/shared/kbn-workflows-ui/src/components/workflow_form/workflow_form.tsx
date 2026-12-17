/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// The package entry also exports `getTestRegistry`, which imports `@rjsf/validator-ajv8`. Ajv
// compiles schemas with `new Function`, so the form imports the component alone.
import type { IChangeEvent } from '@rjsf/core';
import Form from '@rjsf/core/lib/components/Form.js';
import type { ErrorSchema } from '@rjsf/utils';
import React, { useMemo } from 'react';
import type { FormInputs, FormUi } from '@kbn/workflows/spec/schema/triggers/form_trigger_schema';
import { toFormSchema, toFormUiSchema } from './form_schema';
import type { WorkflowFormContext } from './form_templates';
import { pageTemplates } from './form_templates';
import type { WorkflowFormData } from './form_validator';
import { WorkflowFormValidator } from './form_validator';
import { pageWidgets } from './form_widgets';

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
}

const ignoreValidationErrors = (): void => {};

/** Draws a form definition. Load it through `WorkflowForm`, which keeps RJSF in its own chunk. */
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
}: WorkflowFormProps) => {
  const formSchema = useMemo(() => toFormSchema(schema), [schema]);
  const validator = useMemo(() => new WorkflowFormValidator(schema), [schema]);
  const uiSchema = useMemo(() => {
    const resolved = toFormUiSchema(schema, ui);
    return hideSubmit
      ? {
          ...resolved,
          'ui:submitButtonOptions': { ...resolved['ui:submitButtonOptions'], norender: true },
        }
      : resolved;
  }, [schema, ui, hideSubmit]);
  const formContext = useMemo<WorkflowFormContext>(
    () => ({ isSubmitting, isPreview }),
    [isSubmitting, isPreview]
  );

  return (
    <Form
      id={formId}
      schema={formSchema}
      uiSchema={uiSchema}
      formData={formData}
      validator={validator}
      widgets={pageWidgets}
      templates={pageTemplates}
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
