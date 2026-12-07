/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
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
import { convertJsonSchemaToZod } from '@kbn/workflows/spec/lib/build_fields_zod_validator';
import type { PageInputIssue } from '@kbn/workflows/spec/lib/page_inputs';
import { matchesPageInputCondition, validatePageInputs } from '@kbn/workflows/spec/lib/page_inputs';
import type { PageInputs } from '@kbn/workflows/spec/schema/triggers/page_trigger_schema';

/** The values of a page form. The shared validator checks every value. */
export type PageFormData = Record<string, unknown>;

const toProperty = (path: string[]): string => path.map((segment) => `.${segment}`).join('');

/** Turns the issues of the shared validator, or of a 400 from the server, into an RJSF error schema. */
export const toErrorSchema = (issues: PageInputIssue[]): ErrorSchema<PageFormData> => {
  const builder = new ErrorSchemaBuilder<PageFormData>();
  for (const { path, message } of issues) {
    builder.addErrors(message, path);
  }
  return builder.ErrorSchema;
};

/**
 * The RJSF validator, backed by the code that checks the submission on the server.
 *
 * `@rjsf/validator-ajv8` can't run here: Ajv compiles schemas with `new Function`, and the
 * Kibana CSP forbids it. Sharing `validatePageInputs` also means the form and the server agree
 * on what the `if`/`then`/`else` rules require.
 */
export class PageFormValidator implements ValidatorType<PageFormData, RJSFSchema> {
  /**
   * @param inputs The page inputs as the YAML declares them. RJSF gets a copy without `format`
   * (see `toFormSchema`), so the validator uses these.
   */
  constructor(private readonly inputs: PageInputs | undefined) {}

  validateFormData(
    formData: PageFormData | undefined,
    _schema: RJSFSchema,
    _customValidate?: CustomValidator<PageFormData, RJSFSchema>,
    transformErrors?: ErrorTransformer<PageFormData, RJSFSchema>,
    uiSchema?: UiSchema<PageFormData, RJSFSchema>
  ): ValidationData<PageFormData> {
    const result = validatePageInputs(this.inputs, formData ?? {});
    const issues = result.success ? [] : result.issues;
    let errors: RJSFValidationError[] = issues.map(({ path, message }) => {
      const property = toProperty(path);
      return { name: 'page', message, property, stack: `${property} ${message}`.trim() };
    });
    if (transformErrors) {
      errors = transformErrors(errors, uiSchema);
    }
    return { errors, errorSchema: toErrorSchema(issues) };
  }

  toErrorList(errorSchema?: ErrorSchema<PageFormData>, fieldPath: string[] = []) {
    return toErrorList<PageFormData>(errorSchema, fieldPath);
  }

  /** RJSF calls it to check `if` conditions and to match `oneOf` and `anyOf` options. */
  isValid(schema: RJSFSchema, formData: PageFormData | undefined): boolean {
    const jsonSchema = schema as JSONSchema7;
    if (jsonSchema.properties || jsonSchema.required) {
      return matchesPageInputCondition(jsonSchema, formData);
    }
    return convertJsonSchemaToZod(jsonSchema).safeParse(formData).success;
  }

  rawValidation<Result = unknown>(_schema: RJSFSchema, formData?: PageFormData) {
    const result = validatePageInputs(this.inputs, formData ?? {});
    return { errors: (result.success ? [] : result.issues) as Result[] };
  }
}
