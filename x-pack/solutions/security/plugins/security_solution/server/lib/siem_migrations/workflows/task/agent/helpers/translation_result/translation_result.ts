/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MigrationTranslationResult } from '../../../../../../../../common/siem_migrations/constants';
import type { MigrationComments } from '../../../../../../../../common/siem_migrations/model/common.gen';
import type {
  ElasticWorkflow,
  OriginalWorkflow,
} from '../../../../../../../../common/siem_migrations/model/workflow_migration.gen';
import { generateAssistantComment } from '../../../../../common/task/util/comments';
import type { NodeHelperCreator } from '../../../../../common/task/agent/helpers/types';
import type { FidelityReport, GeneratedWorkflow } from '../../types';
import { renderFidelityReport, renderUnsupportedWorkflow } from './render_fidelity_report';

const PLACEHOLDER = 'REPLACE_ME';
const UNTRANSLATABLE_MARKER = '# Untranslatable:';
const PARTIAL_MARKER = '# Partial:';

export type GetTranslationResultParams = Record<string, never>;
export interface TranslationResultInput {
  originalWorkflow: OriginalWorkflow;
  unsupportedReasons: string[];
  generatedWorkflow?: GeneratedWorkflow;
  fidelityReport?: FidelityReport;
}
export interface TranslationResultOutput {
  elastic_workflow: ElasticWorkflow;
  translation_result: MigrationTranslationResult;
  comments: MigrationComments;
}

export const getTranslationResult: NodeHelperCreator<
  GetTranslationResultParams,
  TranslationResultInput,
  TranslationResultOutput
> = () => {
  return async ({ originalWorkflow, unsupportedReasons, generatedWorkflow, fidelityReport }) => {
    // No `id`: `elastic_workflow.id` means "installed" (workflows/data/dsl_queries.ts:28-30); install sets it.
    const base: ElasticWorkflow = {
      title: originalWorkflow.title,
      ...(originalWorkflow.description ? { description: originalWorkflow.description } : {}),
    };
    if (unsupportedReasons.length > 0 || !generatedWorkflow) {
      return {
        elastic_workflow: base,
        translation_result: MigrationTranslationResult.UNTRANSLATABLE,
        comments: [generateAssistantComment(renderUnsupportedWorkflow(unsupportedReasons))],
      };
    }
    const { yaml, valid } = generatedWorkflow;
    // The YAML marker decides untranslatable: a judge row alone can't make an original workflow UNTRANSLATABLE.
    const markers = {
      untranslatable: yaml.includes(UNTRANSLATABLE_MARKER),
      partial: yaml.includes(PLACEHOLDER) || yaml.includes(PARTIAL_MARKER),
    };
    const isPartial =
      !valid ||
      markers.partial ||
      (fidelityReport?.constructs ?? []).some((c) => c.verdict !== 'translated');
    return {
      // The YAML is kept even when untranslatable, so the user can review what was produced.
      elastic_workflow: { ...base, yaml },
      translation_result: markers.untranslatable
        ? MigrationTranslationResult.UNTRANSLATABLE
        : isPartial
          ? MigrationTranslationResult.PARTIAL
          : MigrationTranslationResult.FULL,
      comments: [
        generateAssistantComment(renderFidelityReport(generatedWorkflow, markers, fidelityReport)),
      ],
    };
  };
};
