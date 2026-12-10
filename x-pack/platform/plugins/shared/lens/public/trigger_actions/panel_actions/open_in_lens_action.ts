/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { createAction, IncompatibleActionError } from '@kbn/ui-actions-plugin/public';
import type { LensPublicStart } from '../../plugin';
import { isLensApi } from '../../react_embeddable/type_guards';
import { ACTION_OPEN_IN_LENS } from './constants';
import { getChartInput, getContextEmbeddable } from './helpers';
import type { PanelActionOptions } from './types';

export interface OpenInLensActionOptions extends PanelActionOptions {
  /** Opens the Lens editor in a new tab */
  openInNewTab?: boolean;
}

export const createOpenInLensAction = (
  { navigateToPrefilledEditor }: Pick<LensPublicStart, 'navigateToPrefilledEditor'>,
  { onExecute, openInNewTab, title }: OpenInLensActionOptions = {}
) =>
  createAction({
    id: ACTION_OPEN_IN_LENS,
    type: ACTION_OPEN_IN_LENS,
    order: 17,
    getIconType: () => 'lensApp',
    getDisplayName: () =>
      i18n.translate('xpack.lens.action.openInLens', {
        defaultMessage: 'Open in Lens',
      }),
    isCompatible: async (context) => isLensApi(getContextEmbeddable(context)),
    execute: async (context) => {
      const embeddable = getContextEmbeddable(context);
      if (!isLensApi(embeddable)) throw new IncompatibleActionError();

      onExecute?.();
      navigateToPrefilledEditor(getChartInput(embeddable, { title, withTimeRange: true }), {
        openInNewTab,
      });
    },
  });
