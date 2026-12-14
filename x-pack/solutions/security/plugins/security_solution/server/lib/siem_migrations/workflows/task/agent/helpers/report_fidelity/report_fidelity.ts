/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import * as z from '@kbn/zod/v4';
import { lazySchema } from '@kbn/zod/v4';
import type { InferenceChatModel } from '@kbn/inference-langchain';
import type { NodeHelperCreator } from '../../../../../common/task/agent/helpers/types';
import { formatSubWorkflows } from '../../sub_graphs/prepare_original_workflow/helpers/resolve_sub_workflows';
import type { FidelityReport, GeneratedWorkflow, SubWorkflowReference } from '../../types';
import { FIDELITY_REPORT_PROMPT, FIDELITY_REPORT_RULES } from './prompts';
import { TINES_FIDELITY_REPORT_SCHEMA } from './skill_references';

/** lazySchema: module-level Zod schemas must be lazy (`@kbn/eslint/require_lazy_zod_schema`, .oxlint/kibana.mts:187). */
const FidelityReportSchema = lazySchema(() =>
  z.object({
    constructs: z.array(
      z.object({
        action_guid: z.string().nullable(),
        action_name: z.string(),
        action_slug: z.string().nullable(),
        construct: z
          .string()
          .describe(
            'Action type, transform mode, formula, graph pattern, trigger, credential, or "resource"'
          ),
        verdict: z.enum(['translated', 'partial', 'untranslatable']),
        target: z.string().nullable().describe('Workflow step name and type, or null'),
        intent: z.string().describe('What the Action does, one short sentence'),
        reason: z.string().describe('Specific evidence for the verdict'),
        remediation: z.string().nullable(),
      })
    ),
    further_actions: z.array(z.string()),
  })
);

export interface GetReportFidelityParams {
  model: InferenceChatModel;
}
export interface ReportFidelityInput {
  /** prepareTranslation's `sanitized_original_workflow`: the judge compares against the export itself. */
  sanitizedOriginalWorkflow: string;
  generatedWorkflow: GeneratedWorkflow;
  /** resolveSubWorkflows' resolved sub-stories: the judge must treat their workflow-ids as resolved, not guessed. */
  subWorkflows: SubWorkflowReference[];
}
export interface ReportFidelityOutput {
  fidelity_report: FidelityReport;
}

export const getReportFidelity: NodeHelperCreator<
  GetReportFidelityParams,
  ReportFidelityInput,
  ReportFidelityOutput
> = ({ model }) => {
  const fidelityReport = FIDELITY_REPORT_PROMPT.pipe(
    model.withStructuredOutput(FidelityReportSchema, { name: 'fidelity_report' })
  );
  return async ({ sanitizedOriginalWorkflow, generatedWorkflow, subWorkflows }) => {
    const raw = await fidelityReport.invoke({
      rules: FIDELITY_REPORT_RULES,
      schema: TINES_FIDELITY_REPORT_SCHEMA,
      story: sanitizedOriginalWorkflow,
      valid: String(generatedWorkflow.valid),
      errors: generatedWorkflow.valid
        ? 'None.'
        : generatedWorkflow.errors.map((error) => `- ${error}`).join('\n'),
      yaml: generatedWorkflow.yaml,
      sub_stories: formatSubWorkflows(subWorkflows) || 'None.',
    });
    return { fidelity_report: FidelityReportSchema.parse(raw) };
  };
};
