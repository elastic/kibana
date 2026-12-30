/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  CustomValidator,
  ErrorSchema,
  ErrorTransformer,
  RJSFSchema,
  RJSFValidationError,
  UiSchema,
  ValidationData,
  ValidatorType,
} from '@rjsf/utils';
import { ErrorSchemaBuilder, toErrorList } from '@rjsf/utils';
import type { JSONSchema7 } from 'json-schema';
import type { FieldsZodValidatorOptions } from '@kbn/workflows/spec/lib/build_fields_zod_validator';
import { convertJsonSchemaToZod } from '@kbn/workflows/spec/lib/build_fields_zod_validator';
import type { FormInputIssue } from '@kbn/workflows/spec/lib/form_inputs';
import { validateFormInputs } from '@kbn/workflows/spec/lib/form_inputs';
import type { FormInputs } from '@kbn/workflows/spec/schema/triggers/form_trigger_schema';

/** The values of a form. The shared validator checks every value. */
export type WorkflowFormData = Record<string, unknown>;

const toProperty = (path: string[]): string => path.map((segment) => `.${segment}`).join('');

/** Turns the issues of the shared validator, or of a 400 from the server, into an RJSF error schema. */
export const toErrorSchema = (issues: FormInputIssue[]): ErrorSchema<WorkflowFormData> => {
  const builder = new ErrorSchemaBuilder<WorkflowFormData>();
  for (const { path, message } of issues) {
    builder.addErrors(message, path);
  }
  return builder.ErrorSchema;
};

/**
 * The RJSF validator, backed by the code that checks the submission on the server.
 *
 * `@rjsf/validator-ajv8` can't run here: Ajv compiles schemas with `new Function`, and the
 * Kibana CSP forbids it. Sharing `validateFormInputs` also means the form and the server report
 * the same issues.
 */
export class FormValidator implements ValidatorType<WorkflowFormData, RJSFSchema> {
  /**
   * @param inputs The form inputs. RJSF passes its own copy of the schema, which this ignores.
   * @param options What a `pattern` that RE2 can't compile does. The default rejects every value.
   */
  constructor(
    private readonly inputs: FormInputs | undefined,
    private readonly options?: FieldsZodValidatorOptions
  ) {}

  private readonly fieldIssues = new Map<string, FormInputIssue>();

  /**
   * A field whose text does not parse reports it here. RJSF drops a value of the wrong type, so
   * the form data cannot carry the text to the check.
   */
  setFieldIssue(path: string[], message?: string): void {
    const key = JSON.stringify(path);
    if (message) {
      this.fieldIssues.set(key, { path, message });
    } else {
      this.fieldIssues.delete(key);
    }
  }

  validateFormData(
    formData: WorkflowFormData | undefined,
    _schema: RJSFSchema,
    _customValidate?: CustomValidator<WorkflowFormData, RJSFSchema>,
    transformErrors?: ErrorTransformer<WorkflowFormData, RJSFSchema>,
    uiSchema?: UiSchema<WorkflowFormData, RJSFSchema>
  ): ValidationData<WorkflowFormData> {
    const result = validateFormInputs(this.inputs, formData, this.options);
    const fieldIssues = [...this.fieldIssues.values()];
    const issues = [
      ...(result.success ? [] : result.issues).filter(
        ({ path }) => !this.fieldIssues.has(JSON.stringify(path))
      ),
      ...fieldIssues,
    ];
    let errors: RJSFValidationError[] = issues.map(({ path, message }) => {
      const property = toProperty(path);
      return { name: 'form', message, property, stack: `${property} ${message}`.trim() };
    });
    if (transformErrors) {
      errors = transformErrors(errors, uiSchema);
    }
    return { errors, errorSchema: toErrorSchema(issues) };
  }

  toErrorList(errorSchema?: ErrorSchema<WorkflowFormData>, fieldPath: string[] = []) {
    return toErrorList<WorkflowFormData>(errorSchema, fieldPath);
  }

  /** RJSF calls it to match `oneOf` and `anyOf` options. */
  isValid(schema: RJSFSchema, formData: WorkflowFormData | undefined): boolean {
    return convertJsonSchemaToZod(schema as JSONSchema7, this.options).safeParse(formData).success;
  }

  rawValidation<Result = unknown>(_schema: RJSFSchema, formData?: WorkflowFormData) {
    const result = validateFormInputs(this.inputs, formData, this.options);
    return { errors: (result.success ? [] : result.issues) as Result[] };
  }
}
