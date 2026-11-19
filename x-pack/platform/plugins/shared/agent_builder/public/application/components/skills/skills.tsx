/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AppHeader, type AppHeaderMenu } from '@kbn/app-header';
import { KibanaPageTemplate } from '@kbn/shared-ux-page-kibana-template';
import React from 'react';
import { i18n } from '@kbn/i18n';
import { AGENT_BUILDER_UI_EBT } from '@kbn/agent-builder-common';
import { useNavigation } from '../../hooks/use_navigation';
import { useUiPrivileges } from '../../hooks/use_ui_privileges';
import { appPaths } from '../../utils/app_paths';
import { labels } from '../../utils/i18n';
import { AgentBuilderSkillsTable } from './skills_table';

export const AgentBuilderSkills = () => {
  const { navigateToAgentBuilderUrl } = useNavigation();
  const { manageSkills } = useUiPrivileges();

  const menu: AppHeaderMenu | undefined = manageSkills
    ? {
        primaryActionItem: {
          id: 'newSkill',
          label: labels.skills.newSkillButton,
          iconType: 'plus',
          testId: 'agentBuilderNewSkillButton',
          ebt: {
            action: AGENT_BUILDER_UI_EBT.action.globalManagement.NEW_SKILL,
            detail: AGENT_BUILDER_UI_EBT.entity.SKILL,
          },
          run: () => navigateToAgentBuilderUrl(appPaths.skills.new),
        },
      }
    : undefined;

  return (
    <KibanaPageTemplate data-test-subj="agentBuilderSkillsPage">
      <AppHeader
        title={labels.skills.libraryTitle}
        description={i18n.translate('xpack.agentBuilder.skills.skillsDescription', {
          defaultMessage:
            'Skills define reusable instructions and tool sets that agents use to perform specific tasks. Built-in skills cover common operations, and you can create your own for custom workflows.',
        })}
        menu={menu}
      />
      <KibanaPageTemplate.Section>
        <AgentBuilderSkillsTable />
      </KibanaPageTemplate.Section>
    </KibanaPageTemplate>
  );
};
