/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { AiIndexProperties, GetAiIndexResponse } from '../../../common/http_api/ai_indices';
import type { SelectedSource } from '../components/ai_index_detail/sources/types';
import { toAiIndexSources } from '../utils/sources';
import { contextEngineMutationKeys } from './query_keys';
import { toProperties, useSaveAiIndexField } from './use_save_ai_index_field';

const buildProperties = (
  aiIndex: GetAiIndexResponse,
  selectedSources: SelectedSource[]
): AiIndexProperties => ({
  ...toProperties(aiIndex),
  sources: toAiIndexSources(selectedSources),
});

export const useSaveAiIndexSources = (
  aiIndexId: string | undefined
): {
  saveSources: (aiIndex: GetAiIndexResponse, sources: SelectedSource[]) => Promise<boolean>;
  isSaving: boolean;
} => {
  const { save, isSaving } = useSaveAiIndexField<SelectedSource[]>({
    mutationKey: contextEngineMutationKeys.aiIndex.saveSources(aiIndexId),
    errorTitle: i18n.translate('xpack.contextEngine.saveAiIndexSources.errorTitle', {
      defaultMessage: 'Unable to update sources',
    }),
    warningTitle: i18n.translate('xpack.contextEngine.saveAiIndexSources.warningTitle', {
      defaultMessage: 'Sources saved, but some automations were not updated',
    }),
    buildProperties,
  });

  return { saveSources: save, isSaving };
};
