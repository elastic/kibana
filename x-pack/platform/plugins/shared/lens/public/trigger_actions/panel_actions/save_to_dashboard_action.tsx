/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { skip } from 'rxjs';
import { i18n } from '@kbn/i18n';
import type { CoreStart } from '@kbn/core/public';
import { toMountPoint } from '@kbn/react-kibana-mount';
import { createAction, IncompatibleActionError } from '@kbn/ui-actions-plugin/public';
import { isLensApi } from '../../react_embeddable/type_guards';
import type { LensPublicStart } from '../../plugin';
import type { LensTelemetrySource } from '../../lens_ui_telemetry/track_counter_events';
import { ACTION_SAVE_TO_DASHBOARD } from './constants';
import { getChartInput, getContextEmbeddable } from './helpers';
import type { PanelActionOptions } from './types';

export interface SaveToDashboardActionOptions extends PanelActionOptions {
  /** Where the chart comes from, reported when saving it creates a chart */
  telemetrySource?: LensTelemetrySource;
  /** Also lets the user save the chart to the Lens library */
  isSaveable?: boolean;
  /** Label of the action, instead of "Save to dashboard" */
  displayName?: string;
}

export const createSaveToDashboardAction = (
  core: CoreStart,
  { SaveModalComponent }: Pick<LensPublicStart, 'SaveModalComponent'>,
  {
    telemetrySource,
    onExecute,
    isSaveable = false,
    displayName,
    title,
  }: SaveToDashboardActionOptions = {}
) =>
  createAction({
    id: ACTION_SAVE_TO_DASHBOARD,
    type: ACTION_SAVE_TO_DASHBOARD,
    order: 16,
    getIconType: () => 'save',
    getDisplayName: () =>
      displayName ??
      i18n.translate('xpack.lens.action.saveToDashboard', {
        defaultMessage: 'Save to dashboard',
      }),
    isCompatible: async (context) => isLensApi(getContextEmbeddable(context)),
    execute: async (context) => {
      const embeddable = getContextEmbeddable(context);
      if (!isLensApi(embeddable)) throw new IncompatibleActionError();

      onExecute?.();

      // the save modal renders its own overlay, so it is mounted on its own container
      const container = document.createElement('div');
      document.body.appendChild(container);

      // the modal is not part of the page of the chart, so it is closed when the user navigates away
      const disposables: Array<() => void> = [];
      const close = () => disposables.splice(0).forEach((dispose) => dispose());

      const appSubscription = core.application.currentAppId$.pipe(skip(1)).subscribe(close);
      disposables.push(() => appSubscription.unsubscribe());

      window.addEventListener('popstate', close);
      disposables.push(() => window.removeEventListener('popstate', close));

      disposables.push(
        toMountPoint(
          <SaveModalComponent
            initialInput={getChartInput(embeddable, { title })}
            isSaveable={isSaveable}
            telemetrySource={telemetrySource}
            onClose={close}
          />,
          core
        )(container)
      );
      disposables.push(() => container.remove());
    },
  });
