/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButtonGroup } from '@elastic/eui';
import { i18n } from '@kbn/i18n';

import type { AgentListViewMode } from '../hooks/use_session_agent_list_state';

/** Switches the agent list between the table and the "By version" view. */
export const AgentListViewToggle: React.FC<{
  viewMode: AgentListViewMode;
  onChange: (viewMode: AgentListViewMode) => void;
}> = ({ viewMode, onChange }) => (
  <EuiButtonGroup
    data-test-subj="agentListViewToggle"
    legend={i18n.translate('xpack.fleet.agentList.viewToggleLegend', {
      defaultMessage: 'Agent list view',
    })}
    buttonSize="compressed"
    idSelected={viewMode}
    onChange={(id) => onChange(id as AgentListViewMode)}
    options={[
      {
        id: 'list',
        'data-test-subj': 'agentListViewToggleList',
        label: i18n.translate('xpack.fleet.agentList.viewToggleList', { defaultMessage: 'List' }),
      },
      {
        id: 'byVersion',
        'data-test-subj': 'agentListViewToggleByVersion',
        label: i18n.translate('xpack.fleet.agentList.viewToggleByVersion', {
          defaultMessage: 'By version',
        }),
      },
    ]}
  />
);
