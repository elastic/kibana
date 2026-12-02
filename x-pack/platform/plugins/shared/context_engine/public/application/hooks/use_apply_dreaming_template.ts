/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback } from 'react';
import type { DreamingTemplateConfig } from '../../../common/dreaming_templates';
import { contextEngineMutationKeys } from './query_keys';
import { useDreamingConfigMutation } from './use_save_dreaming_config';

/**
 * Saves an example dreaming config on an AI index and turns dreaming on.
 * Resolves to whether it saved; a failure shows a toast.
 */
export const useApplyDreamingTemplate = (aiIndexId: string) => {
  const { saveConfig, isSaving } = useDreamingConfigMutation(
    aiIndexId,
    contextEngineMutationKeys.aiIndex.applyDreamingTemplate(aiIndexId)
  );

  const applyTemplate = useCallback(
    (config: DreamingTemplateConfig): Promise<boolean> => saveConfig({ enabled: true, ...config }),
    [saveConfig]
  );

  return { applyTemplate, isSaving };
};
