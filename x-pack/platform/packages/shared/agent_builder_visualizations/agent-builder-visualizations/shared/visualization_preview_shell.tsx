/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import type { Query } from '@kbn/es-query';
import React, { useCallback, useEffect, useState } from 'react';
import type { ActionButton, InlineRenderCallbacks } from '@kbn/agent-builder-browser/attachments';
import type {
  StatefulSearchBarProps,
  UnifiedSearchPublicPluginStart,
} from '@kbn/unified-search-plugin/public';
import { DEFAULT_VISUALIZATION_HEIGHT } from './get_visualization_dimensions';
import {
  visualizationEmbeddableStyles,
  visualizationHeaderStyles,
  visualizationNoHeaderStyles,
  visualizationTimePickerContainerClassName,
  visualizationWrapperStyles,
} from './styles';
import { FallbackVisualizationActions } from './visualization_actions';

export interface VisualizationPreviewShellProps {
  actionButtons: ActionButton[];
  registerActionButtons?: InlineRenderCallbacks['registerActionButtons'];
  height?: number;
  dataTestSubj?: string;
  children: React.ReactNode;
  searchBar?: {
    unifiedSearch: UnifiedSearchPublicPluginStart;
    searchBarProps: StatefulSearchBarProps<Query>;
  };
}

/** Shared preview frame and action-button registration for inline visualizations. */
export function VisualizationPreviewShell({
  actionButtons,
  registerActionButtons,
  height = DEFAULT_VISUALIZATION_HEIGHT,
  dataTestSubj,
  searchBar,
  children,
}: VisualizationPreviewShellProps) {
  const [localActionButtons, setLocalActionButtons] = useState<ActionButton[]>([]);
  const registerLocalActionButtons = useCallback((buttons: ActionButton[]) => {
    setLocalActionButtons(buttons);
  }, []);
  const register = registerActionButtons ?? registerLocalActionButtons;
  const shouldRenderLocalActionButtons = !registerActionButtons && localActionButtons.length > 0;

  useEffect(() => {
    register(actionButtons);
    return () => register([]);
  }, [actionButtons, register]);

  return (
    <div data-test-subj={dataTestSubj} css={visualizationWrapperStyles}>
      {shouldRenderLocalActionButtons && (
        <FallbackVisualizationActions buttons={localActionButtons} />
      )}
      {searchBar ? (
        <div css={visualizationHeaderStyles} className={visualizationTimePickerContainerClassName}>
          <searchBar.unifiedSearch.ui.SearchBar {...searchBar.searchBarProps} />
        </div>
      ) : null}
      <div
        css={[
          visualizationEmbeddableStyles(height),
          css({ width: '100%' }),
          !searchBar && visualizationNoHeaderStyles,
        ]}
      >
        {children}
      </div>
    </div>
  );
}
