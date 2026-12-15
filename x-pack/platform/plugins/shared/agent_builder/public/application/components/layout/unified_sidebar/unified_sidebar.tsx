/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import useLocalStorage from 'react-use/lib/useLocalStorage';

import { EuiButtonIcon, EuiFlexGroup, EuiToolTip, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import { AGENT_BUILDER_UI_EBT } from '@kbn/agent-builder-common';

import { storageKeys } from '../../../storage_keys';
import { getChatAgentIdFromPath, getPathWithSwitchedAgent } from '../../../route_config';
import { useAgentBuilderAgents } from '../../../hooks/agents/use_agents';
import { getLastAgentId } from '../../../hooks/use_last_agent_id';
import { useNavigation } from '../../../hooks/use_navigation';
import { useActiveSpaceId } from '../../../context/active_space_context';
import { useValidateAgentId } from '../../../hooks/agents/use_validate_agent_id';
import { appPaths } from '../../../utils/app_paths';
import { ConversationSidebarView } from './views/conversation_view';
import { AgentSelector } from './shared/agent_selector';

const newConversationLabel = i18n.translate('xpack.agentBuilder.sidebar.header.newConversation', {
  defaultMessage: 'New chat',
});

/** The agent picker. Arc shows it at the top of its sidebar. */
export const SidebarAgentPicker: React.FC = () => {
  const { pathname } = useLocation();
  const agentId = getChatAgentIdFromPath(pathname) ?? getLastAgentId();

  return <AgentSelector agentId={agentId} getNavigationPath={getPathWithSwitchedAgent} />;
};

interface UnifiedSidebarProps {
  isCondensed: boolean;
}

/** Agent Builder's part of Arc's sidebar: the pinned and recent chats, New and Search. */
export const UnifiedSidebar: React.FC<UnifiedSidebarProps> = ({ isCondensed }) => {
  const { euiTheme } = useEuiTheme();
  const location = useLocation();
  const agentIdFromUrl = getChatAgentIdFromPath(location.pathname);
  const spaceId = useActiveSpaceId();
  const [, setStoredAgentId] = useLocalStorage<string>(storageKeys.getAgentIdKey(spaceId));
  const { isFetched: isAgentsFetched } = useAgentBuilderAgents();
  const validateAgentId = useValidateAgentId();
  const { navigateToAgentBuilderUrl } = useNavigation();

  useEffect(() => {
    // Only persist agent ID when it's explicitly in the path of a chat
    if (isAgentsFetched && agentIdFromUrl && validateAgentId(agentIdFromUrl)) {
      setStoredAgentId(agentIdFromUrl);
    }
  }, [isAgentsFetched, agentIdFromUrl, validateAgentId, setStoredAgentId]);

  const sidebarContentStyles = css`
    flex: 1;
    position: relative;
    overflow: hidden;
  `;

  const condensedStyles = css`
    padding-block-start: ${euiTheme.size.xs};
    flex-grow: 0;
  `;

  if (isCondensed) {
    return (
      <EuiFlexGroup justifyContent="center" css={condensedStyles} responsive={false}>
        <EuiToolTip content={newConversationLabel} disableScreenReaderOutput>
          <EuiButtonIcon
            iconType="plus"
            display="base"
            color="text"
            size="s"
            aria-label={newConversationLabel}
            onClick={() => {
              navigateToAgentBuilderUrl(
                appPaths.agent.conversations.new({ agentId: agentIdFromUrl ?? getLastAgentId() })
              );
            }}
            {...getEbtProps({
              element: AGENT_BUILDER_UI_EBT.element.sidebar,
              action: AGENT_BUILDER_UI_EBT.action.conversationList.CONVERSATION_START,
            })}
          />
        </EuiToolTip>
      </EuiFlexGroup>
    );
  }

  return (
    <EuiFlexGroup css={sidebarContentStyles}>
      <ConversationSidebarView />
    </EuiFlexGroup>
  );
};
