/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo } from 'react';
import type { AiIndexAutomation, GetAiIndexResponse } from '../../../common/http_api/ai_indices';
import { buildStarterWorkflowYaml } from '../utils/starter_workflow_yaml';
import { useCreateWorkflow } from './use_create_workflow';
import { useSaveAiIndexAutomations } from './use_save_ai_index_automations';

interface UseAutomationsEditorParams {
  aiIndex: GetAiIndexResponse | undefined;
}

export interface UseAutomationsEditorResult {
  automations: AiIndexAutomation[];
  workflowIds: string[];
  isSaving: boolean;
  isCreating: boolean;
  isBusy: boolean;
  deleteAutomation: (value: string) => Promise<boolean>;
  /** Resolves with the new workflow id once it is attached and persisted. */
  createAndAttach: () => Promise<string | undefined>;
}

export const useAutomationsEditor = ({
  aiIndex,
}: UseAutomationsEditorParams): UseAutomationsEditorResult => {
  // The save resolves after the AI index reloads, so navigating to Workflows does not abort it.
  const { saveAutomations, isSaving } = useSaveAiIndexAutomations(aiIndex?.id);
  const { createWorkflow, isCreating } = useCreateWorkflow();

  const automations = useMemo(() => aiIndex?.automations ?? [], [aiIndex?.automations]);
  const workflowIds = useMemo(
    () =>
      automations
        .filter((automation) => automation.type === 'workflow')
        .map((automation) => automation.value),
    [automations]
  );

  const persist = useCallback(
    async (next: AiIndexAutomation[]): Promise<boolean> => {
      if (!aiIndex) {
        return false;
      }
      return saveAutomations(aiIndex, next);
    },
    [aiIndex, saveAutomations]
  );

  const deleteAutomation = useCallback(
    async (value: string) => {
      return persist(automations.filter((automation) => automation.value !== value));
    },
    [automations, persist]
  );

  // Creating a workflow navigates away, so automations are persisted before leaving.
  const createAndAttach = useCallback(async () => {
    if (!aiIndex) {
      return undefined;
    }
    const workflowId = await createWorkflow(buildStarterWorkflowYaml(aiIndex.id));
    if (!workflowId) {
      return undefined;
    }
    const saved = await persist([...automations, { type: 'workflow', value: workflowId }]);
    return saved ? workflowId : undefined;
  }, [aiIndex, automations, createWorkflow, persist]);

  return {
    automations,
    workflowIds,
    isSaving,
    isCreating,
    isBusy: isSaving || isCreating,
    deleteAutomation,
    createAndAttach,
  };
};
