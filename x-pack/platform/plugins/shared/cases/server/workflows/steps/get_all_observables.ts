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
import { getCasesClientFromStepsContext, safeParseCaseForWorkflowOutput } from './utils';

export const getAllObservablesStepDefinition = (
  getCasesClient: (request: KibanaRequest) => Promise<CasesClient>
) =>
  createServerStepDefinition({
    ...getAllObservablesStepCommonDefinition,
    handler: async (context) => {
      const { case_id: caseId, type_keys: typeKeys } = context.input;

      try {
        const casesClient = await getCasesClientFromStepsContext(context, getCasesClient);
        const observables = await casesClient.cases.getAllObservables({ caseId, typeKeys });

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
