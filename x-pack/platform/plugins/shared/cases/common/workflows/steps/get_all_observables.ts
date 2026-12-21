/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { StepCategory } from '@kbn/workflows';
import type { CommonStepDefinition } from '@kbn/workflows-extensions/common';
import { CaseObservable } from '../../bundled-types.gen';
import * as i18n from '../translations';
import {
  MAX_CASE_ID_LENGTH,
  MAX_OBSERVABLE_TYPE_KEY_LENGTH,
  MAX_OBSERVABLES_FIND_TYPE_KEYS,
  MAX_STORED_OBSERVABLES_PER_CASE,
} from '../../constants';
import { CasesStepCaseIdSchema } from './shared';
import { FindSimilarCasesStepTypeId } from './find_similar_cases';

export const GetAllObservablesStepTypeId = 'cases.getAllObservables';

// An empty list is rejected rather than read as every type, so a template that renders to no
// types does not return the whole case.
const TypeKeysSchema = lazySchema(() =>
  z
    .array(z.string().min(1, 'type_keys values are required').max(MAX_OBSERVABLE_TYPE_KEY_LENGTH))
    .min(1)
    .max(MAX_OBSERVABLES_FIND_TYPE_KEYS)
);

const InputSchema = CasesStepCaseIdSchema.extend({
  type_keys: lazySchema(() => TypeKeysSchema.optional()),
  in_common_with_case_id: lazySchema(() =>
    z.string().min(1, 'in_common_with_case_id must not be empty').max(MAX_CASE_ID_LENGTH).optional()
  ),
});

const OutputSchema = lazySchema(() =>
  z.object({
    observables: z.array(CaseObservable).max(MAX_STORED_OBSERVABLES_PER_CASE),
  })
);

type GetAllObservablesStepInputSchema = typeof InputSchema;
type GetAllObservablesStepOutputSchema = typeof OutputSchema;

export type GetAllObservablesStepInput = z.infer<typeof InputSchema>;
export type GetAllObservablesStepOutput = z.infer<typeof OutputSchema>;

export const getAllObservablesStepCommonDefinition: CommonStepDefinition<
  GetAllObservablesStepInputSchema,
  GetAllObservablesStepOutputSchema
> = {
  id: GetAllObservablesStepTypeId,
  category: StepCategory.KibanaCases,
  label: i18n.GET_ALL_OBSERVABLES_STEP_LABEL,
  description: i18n.GET_ALL_OBSERVABLES_STEP_DESCRIPTION,
  documentation: {
    details: i18n.GET_ALL_OBSERVABLES_STEP_DOCUMENTATION_DETAILS,
    examples: [
      `## Read every observable of a case
\`\`\`yaml
- name: get_all_observables
  type: ${GetAllObservablesStepTypeId}
  with:
    case_id: "abc-123-def-456"
\`\`\``,
      `## Read only the IP addresses of a case, with a larger output limit
\`\`\`yaml
- name: get_ip_observables
  type: ${GetAllObservablesStepTypeId}
  max-step-size: 50mb
  with:
    case_id: "abc-123-def-456"
    type_keys:
      - observable-type-ipv4
      - observable-type-ipv6
  # Use steps.get_ip_observables.output.observables to read the values.
\`\`\``,
      `## Read every observable each similar case shares with a case
\`\`\`yaml
- name: find_similar_cases
  type: ${FindSimilarCasesStepTypeId}
  with:
    case_id: "abc-123-def-456"
- name: each_similar_case
  type: foreach
  foreach: "\${{ steps.find_similar_cases.output.cases }}"
  steps:
    - name: get_shared_observables
      type: ${GetAllObservablesStepTypeId}
      with:
        case_id: \${{ foreach.item.id }}
        in_common_with_case_id: "abc-123-def-456"
      # Returns every shared observable that foreach.item.similarities.total_observables counts.
\`\`\``,
    ],
  },
  inputSchema: InputSchema,
  outputSchema: OutputSchema,
};
