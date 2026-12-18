/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { getObservablesStepCommonDefinition } from '../../../common/workflows/steps/get_observables';
import type { Observable } from '../../../common/types/domain';
import type { CasesClient } from '../../client';
import { getCasesClientFromStepsContext, safeParseCaseForWorkflowOutput } from './utils';

// The client lists the case field's observables before the saved objects; the step keeps the
// order of the requested IDs instead.
const inRequestedOrder = (observables: Observable[], ids: string[]): Observable[] => {
  const byId = new Map(observables.map((observable) => [observable.id, observable]));

  return [...new Set(ids)].flatMap((id) => {
    const observable = byId.get(id);
    return observable ? [observable] : [];
  });
};

export const getObservablesStepDefinition = (
  getCasesClient: (request: KibanaRequest) => Promise<CasesClient>
) =>
  createServerStepDefinition({
    ...getObservablesStepCommonDefinition,
    handler: async (context) => {
      const { case_id: caseId, observable_ids: observableIds } = context.input;

      try {
        const casesClient = await getCasesClientFromStepsContext(context, getCasesClient);
        const observables = await casesClient.cases.bulkGetObservables({ caseId, observableIds });

        const output = safeParseCaseForWorkflowOutput(
          getObservablesStepCommonDefinition.outputSchema,
          { observables: inRequestedOrder(observables, observableIds) }
        );

        return { output };
      } catch (error) {
        return { error };
      }
    },
  });
