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
import type { FidelityReport, FidelityVerdict, GeneratedWorkflow } from '../../types';

const PLACEHOLDER = 'REPLACE_ME';
const UNTRANSLATABLE_MARKER = '# TINES-UNTRANSLATABLE:';
const PARTIAL_MARKER = '# TINES-PARTIAL:';
const FIDELITY_LABEL: Record<FidelityVerdict, string> = {
  translated: 'Translated',
  partial: 'Partially translated',
  untranslatable: 'Not translated',
};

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

const list = (items: string[], empty: string) =>
  items.length ? items.map((i) => `- ${i}`).join('\n') : empty;
/** Keeps one table row per construct: a `|` or newline in a name or reason would split it. */
const cell = (value: string | null) => (value ?? '-').replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');

const renderFidelityReport = (
  generatedWorkflow: GeneratedWorkflow,
  fidelityReport?: FidelityReport
): string => {
  const constructs = fidelityReport?.constructs ?? [];
  const count = (verdict: FidelityVerdict) =>
    constructs.filter((c) => c.verdict === verdict).length;
  const notTranslated = constructs.filter((c) => c.verdict !== 'translated');
  const resources = constructs.filter((c) => c.construct === 'resource');
  return [
    `Translated: ${count('translated')} · Partially translated: ${count(
      'partial'
    )} · Not translated: ${count('untranslatable')}`,
    '## Action ↔ Steps',
    // Header, separator and rows in one `\n`-joined block: a blank line would break the markdown table.
    [
      '| Tines Action | Workflow Step | Intent | Fidelity |',
      '| --- | --- | --- | --- |',
      ...constructs.map(
        (c) =>
          `| ${cell(c.action_name)} | ${cell(c.target)} | ${cell(c.intent)} | ${cell(
            `${FIDELITY_LABEL[c.verdict]}. ${c.reason}`
          )} |`
      ),
    ].join('\n'),
    '## Partial or Failure Translation',
    list(
      [
        ...(generatedWorkflow.valid
          ? []
          : generatedWorkflow.errors.map((e) => `Validation: ${e}`)),
        ...notTranslated.map(
          (c) => `${c.action_name}: ${c.reason}${c.remediation ? ` (${c.remediation})` : ''}`
        ),
      ],
      'None.'
    ),
    '## Resources',
    list(
      resources.map((c) => `${c.action_name}: ${FIDELITY_LABEL[c.verdict]}. ${c.reason}`),
      'The original workflow uses no resources.'
    ),
    '## Further Action Required',
    list(fidelityReport?.further_actions ?? [], 'None.'),
  ].join('\n\n');
};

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
        comments: [generateAssistantComment(`## Untranslatable\n\n${list(unsupportedReasons, '')}`)],
      };
    }
    const { yaml, valid } = generatedWorkflow;
    // The YAML marker decides untranslatable: a judge row alone can't make an original workflow UNTRANSLATABLE.
    const isUntranslatable = yaml.includes(UNTRANSLATABLE_MARKER);
    const isPartial =
      !valid ||
      yaml.includes(PLACEHOLDER) ||
      yaml.includes(PARTIAL_MARKER) ||
      (fidelityReport?.constructs ?? []).some((c) => c.verdict !== 'translated');
    return {
      // The YAML is kept even when untranslatable, so the user can review what was produced.
      elastic_workflow: { ...base, yaml },
      translation_result: isUntranslatable
        ? MigrationTranslationResult.UNTRANSLATABLE
        : isPartial
        ? MigrationTranslationResult.PARTIAL
        : MigrationTranslationResult.FULL,
      comments: [generateAssistantComment(renderFidelityReport(generatedWorkflow, fidelityReport))],
    };
  };
};
