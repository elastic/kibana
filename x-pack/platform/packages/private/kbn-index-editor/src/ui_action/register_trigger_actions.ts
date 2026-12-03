/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ACTION_EDIT_LOOKUP_INDEX } from '@kbn/esql-types';
import { EDIT_LOOKUP_INDEX_CONTENT_TRIGGER_ID } from '@kbn/ui-actions-plugin/common/trigger_ids';
import type { EditLookupIndexFlyoutDeps } from '../types';

export function registerIndexEditorActions(deps: EditLookupIndexFlyoutDeps) {
  const { uiActions } = deps;

  // Register index editor triggers and actions
  uiActions.addTriggerActionAsync(
    EDIT_LOOKUP_INDEX_CONTENT_TRIGGER_ID,
    ACTION_EDIT_LOOKUP_INDEX,
    async () => {
      const { createEditLookupIndexContentAction } = await import('./create_edit_index_action');
      return createEditLookupIndexContentAction({
        data: deps.data,
        coreStart: deps.coreStart,
        share: deps.share,
        uiActions: deps.uiActions,
        fieldFormats: deps.fieldFormats,
        fileUpload: deps.fileUpload,
        kql: deps.kql,
      });
    }
  );
}
