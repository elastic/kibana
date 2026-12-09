/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiFlexItem,
  EuiHorizontalRule,
  EuiText,
  euiFontSize,
  type UseEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { useTemplatedConversations } from '../../../../../hooks/use_templated_conversations';
import { appPaths } from '../../../../../utils/app_paths';
import { SidebarNavList } from '../../shared/sidebar_nav_list';

const templatesLabel = i18n.translate('xpack.agentBuilder.sidebar.conversation.templates', {
  defaultMessage: 'Templates',
});

const sectionLabelCss = (euiThemeContext: UseEuiTheme) => css`
  font-size: ${euiFontSize(euiThemeContext, 'xs').fontSize};
  padding: ${euiThemeContext.euiTheme.size.xs} ${euiThemeContext.euiTheme.size.s};
`;

interface TemplateNavProps {
  agentId: string;
  pathname: string;
}

/** Sidebar links to one table per registered conversation template. */
export const TemplateNav: React.FC<TemplateNavProps> = ({ agentId, pathname }) => {
  const { data } = useTemplatedConversations();

  if (!data?.enabled || data.templates.length === 0) {
    return null;
  }

  const items = data.templates.map((template) => ({
    label: template.name,
    path: appPaths.agent.templates.byId({ agentId, templateId: template.id }),
  }));

  return (
    <EuiFlexItem grow={false} data-test-subj="agentBuilderSidebarTemplates">
      <EuiText size="s" color="subdued" css={sectionLabelCss}>
        {templatesLabel}
      </EuiText>
      <SidebarNavList items={items} isActive={(path) => pathname === path} />
      <EuiHorizontalRule margin="s" />
    </EuiFlexItem>
  );
};
