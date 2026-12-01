/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useBatchedPublishingSubjects } from '@kbn/presentation-publishing';
import React, { useEffect } from 'react';
import type { LensInternalApi } from '@kbn/lens-common';
import type { LensApi } from '@kbn/lens-common-2';
import { ExpressionWrapper } from '../expression_wrapper';
import { UserMessages } from '../user_messages/container';
import { useMessages } from './hooks';
import { getViewMode } from '../helper';
import { addLog } from '../logger';
import type { DslCreatePanelServices } from '../inline_editing/dsl_create/panel_empty_state';
import { DslCreatePanelEmptyState } from '../inline_editing/dsl_create/panel_empty_state';
import { isBlankDslAttributes } from '../inline_editing/dsl_create/blank_dsl_state';

export function LensEmbeddableComponent({
  internalApi,
  api,
  onUnmount,
  dslCreateServices,
}: {
  internalApi: LensInternalApi;
  api: LensApi;
  onUnmount: () => void;
  /** Needed to offer starter charts on a blank new panel */
  dslCreateServices?: DslCreatePanelServices;
}) {
  const [
    // Pick up updated params from the observable
    expressionParams,
    // these are blocking errors that can be shown in a badge
    // without replacing the entire panel
    blockingErrors,
    hideTitle,
    panelTitle,
    isNewlyCreated,
    attributes,
  ] = useBatchedPublishingSubjects(
    internalApi.expressionParams$,
    internalApi.validationMessages$,
    api.hideTitle$,
    api.title$,
    internalApi.isNewlyCreated$,
    internalApi.attributes$,
    // listen to view change mode but do not use its actual value
    // just call the Lens API to know whether it's in edit mode
    api.viewMode$
  );
  const canEdit = Boolean(api.isEditingEnabled?.() && getViewMode(api) === 'edit');

  const [warningOrErrors, infoMessages] = useMessages(internalApi);

  // On unmount call all the cleanups
  useEffect(() => {
    addLog(`Mounting Lens Embeddable component: ${api.defaultTitle$?.getValue()}`);
    return onUnmount;
  }, [api, onUnmount]);

  if (dslCreateServices && isNewlyCreated && isBlankDslAttributes(attributes)) {
    return (
      <div
        css={{
          width: '100%',
          height: '100%',
          boxSizing: 'border-box',
          overflow: 'hidden',
        }}
      >
        <DslCreatePanelEmptyState
          {...dslCreateServices}
          onSelect={internalApi.requestStarterConfig}
        />
      </div>
    );
  }

  return (
    <div css={{ width: '100%', height: '100%', position: 'relative' }}>
      {expressionParams == null || blockingErrors.length ? null : (
        <ExpressionWrapper {...expressionParams} paddingTop={hideTitle || !panelTitle?.length} />
      )}
      <UserMessages
        blockingErrors={blockingErrors}
        warningOrErrors={warningOrErrors}
        infoMessages={infoMessages}
        canEdit={canEdit}
      />
    </div>
  );
}
