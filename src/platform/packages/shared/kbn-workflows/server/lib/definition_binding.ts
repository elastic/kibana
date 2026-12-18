/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createSHA256Hash } from '@kbn/crypto';
import { stableStringify } from '@kbn/std';

export interface DefinitionBindingInput {
  yaml: string;
  managed?: boolean;
  originManagedWorkflowId?: string | null;
  managedTemplateValues?: Record<string, unknown> | null;
}

/**
 * What a scheduled workflow task is bound to. The scheduler stores it in the task params when it
 * creates or refreshes the task, and the scheduled runner computes it again from the workflow it
 * loads, so a task only runs the definition it was created for.
 *
 * It is a hash of the exact yaml. A managed workflow's yaml is written by registered code, which
 * upgrades it without a user request to refresh the task from, so it is bound to the inputs a user
 * can change instead: the template values, and the workflow the managed definition comes from.
 */
export const computeDefinitionBinding = ({
  yaml,
  managed,
  originManagedWorkflowId,
  managedTemplateValues,
}: DefinitionBindingInput): string =>
  managed
    ? createSHA256Hash(
        `managed:${stableStringify({
          origin: originManagedWorkflowId ?? null,
          values: managedTemplateValues ?? null,
        })}`
      )
    : createSHA256Hash(yaml);
