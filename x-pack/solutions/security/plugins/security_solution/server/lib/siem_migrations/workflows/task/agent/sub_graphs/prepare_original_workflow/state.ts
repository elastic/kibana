/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Annotation } from '@langchain/langgraph';
import type { OriginalWorkflow } from '../../../../../../../../common/siem_migrations/model/workflow_migration.gen';
import type { SubWorkflowReference, TranslationContext } from '../../types';

export const prepareOriginalWorkflowState = Annotation.Root({
  /**
   * The migration item's original workflow as stored in the index: `title`, `vendor`, `format`, and the raw
   * Tines export JSON in `data` (D3). Set by the task runner and never changed. Nodes that need the
   * export parse `data`.
   */
  original_workflow: Annotation<OriginalWorkflow>(),
  /**
   * The original workflow as the LLM prompts see it (generator and fidelity judge): the export without
   * embedded sub-stories (each is translated as its own workflow) and layout keys, with credential values
   * replaced by "REDACTED". Set by prepareTranslation.
   */
  sanitized_original_workflow: Annotation<string>(),
  /**
   * Why the original workflow can't be translated, one sentence each: an unsupported action
   * (prepareTranslation) or a called story found in neither the export nor the migration
   * (resolveSubWorkflows). Each node appends its reasons. When any exist, the parent graph skips the LLM
   * nodes and translationResult marks the original workflow UNTRANSLATABLE with these reasons in the summary.
   */
  unsupported_reasons: Annotation<string[]>({
    reducer: (current, value) => current.concat(value),
    default: () => [],
  }),
  /** The generator's three text inputs (task, export context, rules and references). Set by prepareTranslation. */
  translation_context: Annotation<TranslationContext>(),
  /**
   * Every workflow this one calls through Send to Story, with the workflow id its `workflow.execute` step
   * must use. Set by resolveSubWorkflows; generateWorkflow lists them in the generator context.
   */
  sub_workflows: Annotation<SubWorkflowReference[]>({
    reducer: (_current, value) => value,
    default: () => [],
  }),
});
