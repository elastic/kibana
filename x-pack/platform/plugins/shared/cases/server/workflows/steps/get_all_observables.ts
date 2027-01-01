/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { getAllObservablesStepCommonDefinition } from '../../../common/workflows/steps/get_all_observables';
import type { CasesClient } from '../../client';
import { INPUT_RENDERED_TO_NOTHING_MESSAGE } from './translations';
import { getCasesClientFromStepsContext, safeParseCaseForWorkflowOutput } from './utils';

export const getAllObservablesStepDefinition = (
  getCasesClient: (request: KibanaRequest) => Promise<CasesClient>
) =>
  createServerStepDefinition({
    ...getAllObservablesStepCommonDefinition,
    handler: async (context) => {
      try {
        // The engine renders templates without checking the input schema, so a type_keys
        // template that renders to an empty list would otherwise read every type.
        const {
          case_id: caseId,
          type_keys: typeKeys,
          in_common_with_case_id: inCommonWithCaseId,
        } = getAllObservablesStepCommonDefinition.inputSchema.parse(context.input);

        // A template that points at nothing, or ends in `| default: []`, renders to undefined, which
        // the schema accepts as a filter that was not set.
        const { rawInput } = context;
        if (rawInput.type_keys != null && typeKeys === undefined) {
          throw new Error(INPUT_RENDERED_TO_NOTHING_MESSAGE('type_keys'));
        }
        if (rawInput.in_common_with_case_id != null && inCommonWithCaseId === undefined) {
          throw new Error(INPUT_RENDERED_TO_NOTHING_MESSAGE('in_common_with_case_id'));
        }

        const casesClient = await getCasesClientFromStepsContext(context, getCasesClient);
        const observables = await casesClient.cases.getAllObservables({
          caseId,
          typeKeys,
          inCommonWithCaseId,
        });

        const output = safeParseCaseForWorkflowOutput(
          getAllObservablesStepCommonDefinition.outputSchema,
          { observables }
        );

        return { output };
      } catch (error) {
        return { error };
      }
    },
  });
