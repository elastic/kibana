/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TimeRange } from '@kbn/es-query';
import React, { useCallback, useState } from 'react';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { KbnDangerCallout } from '@kbn/ui-callout';
import {
  type ActionButton,
  type InlineRenderCallbacks,
} from '@kbn/agent-builder-browser/attachments';
import type { VisualizationServices } from '../services';
import { useLensInput } from './use_lens_input';
import type { SearchContext } from '../shared/get_search_context';
import { BaseVisualization } from '../shared/base_visualization';
import { FallbackVisualizationActions } from '../shared/visualization_actions';
import { visualizationWrapperStyles } from '../shared/styles';
import { getVisualizationDimensionsFromLensConfig } from '../shared/get_visualization_dimensions';

export function VisualizeLens({
  services,
  lensConfig,
  timeRange,
  searchContext,
  registerActionButtons,
}: {
  services: VisualizationServices;
  lensConfig: any;
  timeRange?: TimeRange;
  searchContext?: SearchContext;
  registerActionButtons?: InlineRenderCallbacks['registerActionButtons'];
}) {
  const { lens, dataViews } = services;
  const { lensInput, setLensInput, isLoading, error } = useLensInput({
    lens,
    dataViews,
    lensConfig,
    timeRange,
    searchContext,
  });
  const { height, width } = getVisualizationDimensionsFromLensConfig(
    lensConfig as Record<string, unknown>
  );

  const [localActionButtons, setLocalActionButtons] = useState<ActionButton[]>([]);
  const registerLocalActionButtons = useCallback((buttons: ActionButton[]) => {
    setLocalActionButtons(buttons);
  }, []);
  const shouldRenderLocalActionButtons = !registerActionButtons && localActionButtons.length > 0;

  if (error) {
    return (
      <KbnDangerCallout
        title={i18n.translate('xpack.agentBuilder.visualization.lens.errorTitle', {
          defaultMessage: 'Unable to render visualization',
        })}
        text={error.message}
        size="s"
        announceOnMount
      />
    );
  }

  return (
    <div
      data-test-subj="lensVisualization"
      css={[visualizationWrapperStyles, width !== undefined ? css({ maxWidth: width }) : undefined]}
    >
      {shouldRenderLocalActionButtons && (
        <FallbackVisualizationActions buttons={localActionButtons} />
      )}
      <BaseVisualization
        services={services}
        lensInput={lensInput}
        setLensInput={setLensInput}
        isLoading={isLoading}
        registerActionButtons={registerActionButtons ?? registerLocalActionButtons}
        height={height}
      />
    </div>
  );
}
