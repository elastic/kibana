/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AppHeader, type AppHeaderMenu } from '@kbn/app-header';
import { KibanaPageTemplate } from '@kbn/shared-ux-page-kibana-template';
import React, { useCallback, useState } from 'react';
import { i18n } from '@kbn/i18n';
import { AGENT_BUILDER_UI_EBT } from '@kbn/agent-builder-common';
import { labels } from '../../utils/i18n';
import { useUiPrivileges } from '../../hooks/use_ui_privileges';
import { AgentBuilderPluginsTable } from './plugins_table';
import { InstallFromUrlModal } from './install_from_url_modal';
import { UploadPluginModal } from './upload_plugin_modal';

type InstallModal = 'url' | 'upload';

export const AgentBuilderPlugins = () => {
  const { manageTools } = useUiPrivileges();
  const [openModal, setOpenModal] = useState<InstallModal | null>(null);
  const closeModal = useCallback(() => setOpenModal(null), []);

  const menu: AppHeaderMenu | undefined = manageTools
    ? {
        primaryActionItem: {
          id: 'installPlugin',
          label: labels.plugins.installPluginButton,
          iconType: 'plusCircle',
          testId: 'agentBuilderInstallPluginButton',
          ebt: {
            action: AGENT_BUILDER_UI_EBT.action.globalManagement.INSTALL_PLUGIN,
            detail: AGENT_BUILDER_UI_EBT.entity.PLUGIN,
          },
          items: [
            {
              id: 'installFromUrl',
              label: labels.plugins.installFromUrlMenuItem,
              iconType: 'link',
              testId: 'agentBuilderInstallFromUrlMenuItem',
              ebt: {
                action: AGENT_BUILDER_UI_EBT.action.globalManagement.INSTALL_FROM_URL,
                detail: AGENT_BUILDER_UI_EBT.entity.PLUGIN,
              },
              run: () => setOpenModal('url'),
            },
            {
              id: 'uploadZip',
              label: labels.plugins.uploadMenuItem,
              iconType: 'upload',
              testId: 'agentBuilderUploadPluginMenuItem',
              ebt: {
                action: AGENT_BUILDER_UI_EBT.action.globalManagement.UPLOAD_PLUGIN,
                detail: AGENT_BUILDER_UI_EBT.entity.PLUGIN,
              },
              run: () => setOpenModal('upload'),
            },
          ],
        },
      }
    : undefined;

  return (
    <>
      <KibanaPageTemplate data-test-subj="agentBuilderPluginsPage">
        <AppHeader
          title={labels.plugins.libraryTitle}
          description={i18n.translate('xpack.agentBuilder.plugins.pluginsDescription', {
            defaultMessage:
              'Plugins are installable packages that bundle agent capabilities such as skills, and are compatible with the Claude agent plugin specification.',
          })}
          menu={menu}
        />
        <KibanaPageTemplate.Section>
          <AgentBuilderPluginsTable />
        </KibanaPageTemplate.Section>
      </KibanaPageTemplate>
      {openModal === 'url' && <InstallFromUrlModal onClose={closeModal} />}
      {openModal === 'upload' && <UploadPluginModal onClose={closeModal} />}
    </>
  );
};
