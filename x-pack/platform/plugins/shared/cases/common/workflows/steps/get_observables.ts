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
import { MAX_OBSERVABLES_PER_EVENT, OBSERVABLE_ID_MAX_LENGTH } from '../../constants';
import { CasesStepCaseIdSchema } from './shared';

export const GetObservablesStepTypeId = 'cases.getObservables';

// The same limit caps the IDs of one cases.observablesAdded event, so event.observableIds fits as is.
const ObservableIdsSchema = lazySchema(() =>
  z
    .array(z.string().min(1, 'observable_ids values are required').max(OBSERVABLE_ID_MAX_LENGTH))
    .min(1)
    .max(MAX_OBSERVABLES_PER_EVENT)
);

const InputSchema = CasesStepCaseIdSchema.extend({
  observable_ids: ObservableIdsSchema,
});

const OutputSchema = lazySchema(() =>
  z.object({
    observables: z.array(CaseObservable).max(MAX_OBSERVABLES_PER_EVENT),
  })
);

type GetObservablesStepInputSchema = typeof InputSchema;
type GetObservablesStepOutputSchema = typeof OutputSchema;

export type GetObservablesStepInput = z.infer<typeof InputSchema>;
export type GetObservablesStepOutput = z.infer<typeof OutputSchema>;

export const getObservablesStepCommonDefinition: CommonStepDefinition<
  GetObservablesStepInputSchema,
  GetObservablesStepOutputSchema
> = {
  id: GetObservablesStepTypeId,
  category: StepCategory.KibanaCases,
  label: i18n.GET_OBSERVABLES_STEP_LABEL,
  description: i18n.GET_OBSERVABLES_STEP_DESCRIPTION,
  documentation: {
    details: i18n.GET_OBSERVABLES_STEP_DOCUMENTATION_DETAILS,
    examples: [
      `## Read observables by ID
\`\`\`yaml
- name: get_observables
  type: ${GetObservablesStepTypeId}
  with:
    case_id: "abc-123-def-456"
    observable_ids:
      - "obs-789"
      - "obs-012"
\`\`\``,
      `## Read the values of the observables a trigger reports
\`\`\`yaml
triggers:
  - type: cases.observablesAdded
steps:
  - name: get_observables
    type: ${GetObservablesStepTypeId}
    with:
      case_id: \${{ event.caseId }}
      observable_ids: \${{ event.observableIds }}
  # Use steps.get_observables.output.observables to read the values.
\`\`\``,
    ],
  },
  inputSchema: InputSchema,
  outputSchema: OutputSchema,
};
