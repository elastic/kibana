/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AppHeader, type AppHeaderBadge, type AppHeaderMenu } from '@kbn/app-header';
import { KibanaPageTemplate } from '@kbn/shared-ux-page-kibana-template';
import { AGENT_BUILDER_UI_EBT } from '@kbn/agent-builder-common';
import React from 'react';
import { useConnectorsActions } from '../../context/connectors_provider';
import { labels } from '../../utils/i18n';
import { AgentBuilderConnectorsTable } from './table/connectors_table';
import { useHasConnectorsAllPrivileges } from '../../hooks/use_has_connectors_all_privileges';

const badges: AppHeaderBadge[] = [
  {
    label: labels.connectors.techPreviewBadgeLabel,
    tooltip: labels.connectors.techPreviewBadgeDescription,
    color: 'hollow',
  },
];

export const AgentBuilderConnectors = () => {
  const { openCreateFlyout } = useConnectorsActions();
  const hasAllPrivileges = useHasConnectorsAllPrivileges();

  const menu: AppHeaderMenu | undefined = hasAllPrivileges
    ? {
        primaryActionItem: {
          id: 'createConnector',
          label: labels.connectors.createButton,
          iconType: 'plusCircle',
          ebt: { action: AGENT_BUILDER_UI_EBT.action.connectors.CREATE_CONNECTOR },
          run: () => openCreateFlyout(),
        },
      }
    : undefined;

  return (
    <KibanaPageTemplate data-test-subj="agentBuilderConnectorsPage">
      <AppHeader
        title={labels.connectors.libraryTitle}
        description={labels.connectors.pageDescription}
        {...{ badges, menu }}
      />
      <KibanaPageTemplate.Section>
        <AgentBuilderConnectorsTable />
      </KibanaPageTemplate.Section>
    </KibanaPageTemplate>
  );
};
