/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { useHistory } from 'react-router-dom';

import { EuiButtonEmpty, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { css } from '@emotion/react';

import { getEbtProps } from '@kbn/ebt-click';
import { AGENT_BUILDER_UI_EBT } from '@kbn/agent-builder-common';
import { getLastAgentId } from '../../../../hooks/use_last_agent_id';
import { appPaths } from '../../../../utils/app_paths';
import { AgentSelector } from './agent_selector';

const labels = {
  manageComponents: i18n.translate('xpack.agentBuilder.sidebar.header.manageComponents', {
    defaultMessage: 'Manage components',
  }),
};

interface SidebarHeaderProps {
  sidebarView: 'conversation' | 'manage';
  agentId: string;
  getNavigationPath: (newAgentId: string) => string;
}

/** The menu title: the agent selector, or the way back from managing components. */
export const SidebarHeader: React.FC<SidebarHeaderProps> = ({
  sidebarView,
  agentId,
  getNavigationPath,
}) => {
  const { euiTheme } = useEuiTheme();
  const history = useHistory();

  if (sidebarView === 'conversation') {
    return <AgentSelector agentId={agentId} getNavigationPath={getNavigationPath} />;
  }

  return (
    <EuiButtonEmpty
      iconType="chevronSingleLeft"
      iconSide="left"
      size="s"
      flush="both"
      color="text"
      css={css`
        color: ${euiTheme.colors.textHeading};
      `}
      onClick={() => {
        history.push(appPaths.agent.root({ agentId: getLastAgentId() }));
      }}
      {...getEbtProps({
        element: AGENT_BUILDER_UI_EBT.element.sidebar,
        action: AGENT_BUILDER_UI_EBT.action.navSidebar.SIDEBAR_LAYER_TRANSITION,
        detail: AGENT_BUILDER_UI_EBT.detail.layerTransition.BACK_CLICK,
      })}
    >
      {labels.manageComponents}
    </EuiButtonEmpty>
  );
};
