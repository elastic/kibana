/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export {
  insertStep,
  modifyStep,
  modifyStepProperty,
  modifyWorkflowProperty,
  deleteStep,
  detectIndent,
  WORKFLOW_PROPERTY_KEYS,
} from './yaml_edit_utils';
export type { StepDefinition, EditResult } from './yaml_edit_utils';
export { getStepNode } from './get_step_node';
export { unwrapSection, wrapStepsInSection } from './section_edit';
export type { WrapResult } from './section_edit';
export {
  buildExtractedWorkflowYaml,
  readSectionForExtraction,
  replaceSectionWithWorkflowExecute,
} from './section_extract';
export type { ExtractionResult, SectionExtraction } from './section_extract';
