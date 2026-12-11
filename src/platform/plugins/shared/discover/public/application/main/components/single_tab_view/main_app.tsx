/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useEffect } from 'react';
import { RootDragDropProvider } from '@kbn/dom-drag-drop';
import { useInternalStateSelector } from '../../state_management/redux';
import { DiscoverLayout } from '../layout';
import { addHelpMenuToAppChrome } from '../../../../components/help_menu/help_menu_util';
import { useDiscoverServices } from '../../../../hooks/use_discover_services';
import { useSavedSearchAliasMatchRedirect } from '../../../../hooks/saved_search_alias_match_redirect';
import { useAdHocDataViews } from '../../hooks/use_adhoc_data_views';
import { DiscoverAgentBuilderConfig } from './discover_agent_builder_config';
import { useDiscoverWebmcpTools } from './use_discover_webmcp_tools';

const DiscoverLayoutMemoized = React.memo(DiscoverLayout);

export function DiscoverMainApp() {
  const services = useDiscoverServices();
  const discoverSession = useInternalStateSelector((state) => state.persistedDiscoverSession);
  const { chrome, docLinks, spaces, history } = services;

  /**
   * Adhoc data views functionality
   */
  useAdHocDataViews();

  // Dev-only WebMCP pilot tools; a no-op in production and when the plugin is absent.
  useDiscoverWebmcpTools();

  // TODO: Move this higher up in the component tree
  useEffect(() => {
    addHelpMenuToAppChrome(chrome, docLinks);
  }, [chrome, docLinks]);

  // TODO: Move this higher up in the component tree
  useSavedSearchAliasMatchRedirect({ discoverSession, spaces, history });

  return (
    <RootDragDropProvider>
      <DiscoverAgentBuilderConfig />
      <DiscoverLayoutMemoized />
    </RootDragDropProvider>
  );
}
