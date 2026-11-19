/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import useLocalStorage from 'react-use/lib/useLocalStorage';

import { EuiFlexGroup, EuiFlexItem, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';

import { storageKeys } from '../../../storage_keys';
import {
  getSidebarViewForRoute,
  getAgentIdFromPath,
  getPathWithSwitchedAgent,
} from '../../../route_config';
import { useAgentBuilderAgents } from '../../../hooks/agents/use_agents';
import { getLastAgentId } from '../../../hooks/use_last_agent_id';
import { useActiveSpaceId } from '../../../context/active_space_context';
import { useValidateAgentId } from '../../../hooks/agents/use_validate_agent_id';
import { ConversationSidebarView } from './views/conversation_view';
import { ManageSidebarView } from './views/manage_view';
import { SidebarHeader } from './shared/sidebar_header';

const contentStyles = css`
  flex: 1;
  position: relative;
  overflow: hidden;
  min-height: 0;
`;

/** Remembers the agent in the URL path as the last used agent. */
export const usePersistAgentIdFromPath = () => {
  const { pathname } = useLocation();
  const agentIdFromUrl = getAgentIdFromPath(pathname);
  const spaceId = useActiveSpaceId();
  const [, setStoredAgentId] = useLocalStorage<string>(storageKeys.getAgentIdKey(spaceId));
  const { isFetched: isAgentsFetched } = useAgentBuilderAgents();
  const validateAgentId = useValidateAgentId();

  useEffect(() => {
    if (isAgentsFetched && agentIdFromUrl && validateAgentId(agentIdFromUrl)) {
      setStoredAgentId(agentIdFromUrl);
    }
  }, [isAgentsFetched, agentIdFromUrl, validateAgentId, setStoredAgentId]);
};

/** The menu title: the agent selector, or the way back from managing components. */
export const UnifiedSidebarTitle: React.FC = () => {
  const { pathname } = useLocation();
  const getNavigationPath = useCallback(
    (newAgentId: string) => getPathWithSwitchedAgent(pathname, newAgentId),
    [pathname]
  );

  return (
    <SidebarHeader
      sidebarView={getSidebarViewForRoute(pathname)}
      agentId={getAgentIdFromPath(pathname) ?? getLastAgentId()}
      getNavigationPath={getNavigationPath}
    />
  );
};

interface UnifiedSidebarProps {
  /** Rendered beside the agent selector, e.g. the menu's pin button. */
  headerAction?: React.ReactNode;
}

/** The menu body for the current route, led by the agent selector. */
export const UnifiedSidebar: React.FC<UnifiedSidebarProps> = ({ headerAction }) => {
  const { euiTheme } = useEuiTheme();
  const { pathname } = useLocation();
  const sidebarView = getSidebarViewForRoute(pathname);

  const topRowStyles = css`
    padding: ${euiTheme.size.s} ${euiTheme.size.base} 0;
  `;

  return (
    <EuiFlexGroup direction="column" gutterSize="none" responsive={false} css={contentStyles}>
      <EuiFlexGroup
        alignItems="center"
        justifyContent="spaceBetween"
        gutterSize="s"
        responsive={false}
        css={topRowStyles}
      >
        <EuiFlexItem grow={false}>
          <UnifiedSidebarTitle />
        </EuiFlexItem>
        {headerAction && <EuiFlexItem grow={false}>{headerAction}</EuiFlexItem>}
      </EuiFlexGroup>
      {sidebarView === 'conversation' && <ConversationSidebarView />}
      {sidebarView === 'manage' && <ManageSidebarView pathname={pathname} />}
    </EuiFlexGroup>
  );
};
