/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  AttachmentRenderProps,
  InlineRenderCallbacks,
} from '@kbn/agent-builder-browser/attachments';
import { useEffect, useSyncExternalStore } from 'react';
import type { SloDefinitionAttachment } from '../../common/agent_builder/slo_definition_attachment';
import type { SloDefinitionSaver } from './save_slo_definition';

export interface SloDefinitionContentProps extends AttachmentRenderProps<SloDefinitionAttachment> {
  saver: SloDefinitionSaver;
  registerActionButtons?: InlineRenderCallbacks['registerActionButtons'];
}

/** Redraws the header of the attachment after a save, so that its "Not saved" badge goes away. */
export const useRedrawHeaderOnceSaved = ({
  attachment,
  saver,
  registerActionButtons,
}: SloDefinitionContentProps): void => {
  const isSaved = useSyncExternalStore(saver.subscribe, () => saver.isSaved(attachment));

  // Agent Builder does not redraw the header when only the sync date of the attachment changes, but
  // it does when buttons are registered.
  useEffect(() => {
    if (isSaved) {
      registerActionButtons?.([]);
    }
  }, [isSaved, registerActionButtons]);
};
