/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { z } from '@kbn/zod/v4';

/**
 * `json-liquid` is JSON text that may hold Liquid (`{{ }}` / `{% %}`): it is stored as a string,
 * never parsed into an object, because it is only valid JSON once the engine has rendered it.
 */
export type WorkflowFormLanguage = 'json' | 'kuery' | 'plaintext' | 'esql' | 'json-liquid';

/**
 * Hints for the step form, written on a schema as `.meta({ workflowForm: { … } })`. They are
 * read by the visual editor only; they are removed from the JSON schema and the step definition
 * hash (`omitWorkflowFormMeta`), so changing one never changes a step's contract.
 */
export interface WorkflowFormMeta {
  /** The field's label in the form. Unlike `title`, it is not shown by the YAML editor. */
  label?: string;
  /** `true` puts an optional field in Advanced, `false` promotes it into Configuration. */
  advanced?: boolean;
  /** The language the field's text is edited in. */
  language?: WorkflowFormLanguage;
  /** The field usually holds a reference to earlier data, so it opens on Data when empty. */
  preferData?: boolean;
  /** `false` when the engine reads the value exactly as typed, so the form offers no references. */
  templatable?: boolean;
  /** The form edits this map as name/value rows (nested values stay JSON). */
  keyValue?: boolean;
}

declare module 'zod/v4/core' {
  interface GlobalMeta {
    /** Step form hints; see `WorkflowFormMeta`. */
    workflowForm?: WorkflowFormMeta;
  }
}

/**
 * A `z.toJSONSchema` `override` that removes the form hints, so they reach neither the workflow
 * JSON schema nor the step definition hash.
 */
export const omitWorkflowFormMeta = ({
  jsonSchema,
}: {
  jsonSchema: z.core.JSONSchema.BaseSchema;
}) => {
  delete jsonSchema.workflowForm;
};
