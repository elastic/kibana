/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Annotation } from '@langchain/langgraph';
import { uniq } from 'lodash';
import { MigrationTranslationResult } from '../../../../../../common/siem_migrations/constants';
import type { MigrationComments } from '../../../../../../common/siem_migrations/model/common.gen';
import type { ElasticWorkflow } from '../../../../../../common/siem_migrations/model/workflow_migration.gen';
import { prepareOriginalWorkflowState } from './sub_graphs/prepare_original_workflow/state';
import type { FidelityReport, GeneratedWorkflow } from './types';

export const migrateWorkflowState = Annotation.Root({
  /**
   * Keys shared with the prepareOriginalWorkflow subgraph: original_workflow, sanitized_original_workflow,
   * unsupported_reasons, translation_context, sub_workflows. Declared (and commented) there.
   */
  ...prepareOriginalWorkflowState.spec,
  /**
   * Id of the migration item being translated: its document id in the workflow migrations index.
   * Set by the task runner; the runner saves the result under it.
   */
  id: Annotation<string>(),
  /**
   * The generator's last YAML, whether it passed schema validation, and the validation errors. Kept even
   * when invalid, so the user can fix it. Set by generateWorkflow.
   */
  generated_workflow: Annotation<GeneratedWorkflow>(),
  /**
   * The judge's verdict for each Tines construct (translated, partial, untranslatable) and the steps the
   * user must take. Set by reportFidelity; translationResult renders it into the summary comment.
   */
  fidelity_report: Annotation<FidelityReport>(),
  /**
   * The translated workflow saved on the migration item: title, description and YAML. Never `id`, which
   * means "installed" (workflows/data/dsl_queries.ts:28-30). Set by translationResult.
   */
  elastic_workflow: Annotation<ElasticWorkflow>(),
  /** FULL, PARTIAL or UNTRANSLATABLE, by the result rule. Set by translationResult. */
  translation_result: Annotation<MigrationTranslationResult>({
    reducer: (_current, value) => value,
    default: () => MigrationTranslationResult.UNTRANSLATABLE,
  }),
  /**
   * Comments saved on the migration item and shown in the Summary tab. translationResult adds one
   * assistant comment: the fidelity report, or the reasons the original workflow is untranslatable.
   */
  comments: Annotation<MigrationComments>({
    reducer: (current, value) => uniq(value ? (current ?? []).concat(value) : current),
    default: () => [],
  }),
});
