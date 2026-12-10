/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiButtonGroup } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import React from 'react';
import { CONTEXT_ENGINE_UI_EBT } from '../../../../common/telemetry';

const KI_VIEW_MODES = ['list', 'graph'] as const;
export type KiViewMode = (typeof KI_VIEW_MODES)[number];

const viewModeOptions = [
  {
    id: 'list',
    label: i18n.translate('xpack.contextEngine.aiIndexDetail.listKi.viewMode.list', {
      defaultMessage: 'List',
    }),
    'data-test-subj': 'contextListKiViewMode-list',
    ...getEbtProps({
      element: CONTEXT_ENGINE_UI_EBT.element.aiIndexDetailPageListKiPanel,
      action: CONTEXT_ENGINE_UI_EBT.action.listKi.VIEW_MODE_LIST,
    }),
  },
  {
    id: 'graph',
    label: i18n.translate('xpack.contextEngine.aiIndexDetail.listKi.viewMode.graph', {
      defaultMessage: 'Graph',
    }),
    'data-test-subj': 'contextListKiViewMode-graph',
    ...getEbtProps({
      element: CONTEXT_ENGINE_UI_EBT.element.aiIndexDetailPageListKiPanel,
      action: CONTEXT_ENGINE_UI_EBT.action.listKi.VIEW_MODE_GRAPH,
    }),
  },
];

export interface KiViewModeToggleProps {
  viewMode: KiViewMode;
  onViewModeChange: (viewMode: KiViewMode) => void;
}

/** The List/Graph switch, shown in the header of both views. */
export const KiViewModeToggle = ({
  viewMode,
  onViewModeChange,
}: KiViewModeToggleProps): React.ReactElement => (
  <EuiButtonGroup
    legend={i18n.translate('xpack.contextEngine.aiIndexDetail.listKi.viewMode.legend', {
      defaultMessage: 'Show the Knowledge documents as',
    })}
    options={viewModeOptions}
    idSelected={viewMode}
    onChange={(id) => {
      const nextMode = KI_VIEW_MODES.find((mode) => mode === id);
      if (nextMode) {
        onViewModeChange(nextMode);
      }
    }}
    buttonSize="s"
    data-test-subj="contextListKiViewMode"
  />
);
