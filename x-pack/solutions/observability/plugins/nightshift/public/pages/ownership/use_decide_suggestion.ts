/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { useCallback } from 'react';
import { useOwnershipApiActions } from '../../data/ownership/use_ownership_api';
import { useKibana } from '../../hooks/use_kibana';
import { FIELD_LABELS, asyncAnswersFor } from './to_confirm';
import type { SuggestionView } from './suggestions';

/**
 * Accept or dismiss one suggestion from its field row, at once, with a toast. A failed write
 * already toasts its own error.
 */
export const useDecideSuggestion = () => {
  const actions = useOwnershipApiActions();
  const { toasts } = useKibana().services.notifications;
  return useCallback(
    async (view: SuggestionView, accept: boolean) => {
      const name = (FIELD_LABELS[view.field] ?? view.field).toLowerCase();
      const answers = asyncAnswersFor(view.item, actions);
      try {
        await (accept ? answers.yes : answers.no).run();
        toasts.addSuccess({
          title: accept
            ? i18n.translate('xpack.nightshift.fieldRow.accepted', {
                defaultMessage: 'Accepted the {field} suggestion',
                values: { field: name },
              })
            : i18n.translate('xpack.nightshift.fieldRow.dismissed', {
                defaultMessage: 'Dismissed the {field} suggestion',
                values: { field: name },
              }),
        });
      } catch {
        // The write's own toast says what failed.
      }
    },
    [actions, toasts]
  );
};
