/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import {
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiText,
  EuiToolTip,
  type UseEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { EmbeddableConversationRightActions } from './embeddable_conversation_actions';
import { EmbeddableConversationTitle } from './embeddable_conversation_title';
import { EmbeddableMenuButton } from './embeddable_menu_button';
import { useResolvedAgent } from '../../../hooks/agents/use_resolved_agent';
import { useAgentId, useHasActiveConversation } from '../../../hooks/use_conversation';
import { useConversationTemplateDisplay } from '../../../hooks/use_conversation_template_display';
import { useThreadParent, type ThreadParent } from '../../../hooks/use_thread_parent';

const newConversationTitleLabel = i18n.translate(
  'xpack.agentBuilder.embeddableHeader.newConversation',
  {
    defaultMessage: 'New Conversation',
  }
);

const getBackToParentLabel = (parentTitle: string): string =>
  i18n.translate('xpack.agentBuilder.embeddableHeader.backToParent', {
    defaultMessage: 'Back to {parentTitle}',
    values: { parentTitle },
  });

const headerStyles = ({ euiTheme }: UseEuiTheme) => css`
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: ${euiTheme.size.s};
  width: 100%;
`;

const centerColumnStyles = css`
  overflow: hidden;
`;

const newConversationTitleStyles = ({ euiTheme }: UseEuiTheme) => css`
  font-weight: ${euiTheme.font.weight.semiBold};
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
`;

const subtitleStyles = ({ euiTheme }: UseEuiTheme) => css`
  display: flex;
  align-items: center;
  gap: ${euiTheme.size.xs};
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
`;

const backButtonStyles = ({ euiTheme }: UseEuiTheme) => css`
  color: ${euiTheme.colors.textSubdued};
`;

const ThreadParentBackButton: React.FC<{ parent: ThreadParent }> = ({ parent }) => {
  const label = getBackToParentLabel(parent.title);

  return (
    <EuiFlexItem grow={false}>
      <EuiToolTip content={label} disableScreenReaderOutput>
        <EuiButtonIcon
          iconType="sortLeft"
          color="text"
          display="empty"
          size="s"
          css={backButtonStyles}
          href={parent.href}
          onClick={parent.onClick}
          aria-label={label}
          data-test-subj="agentBuilderThreadParentBackButton"
        />
      </EuiToolTip>
    </EuiFlexItem>
  );
};

interface EmbeddableConversationHeaderProps {
  onClose?: () => void;
  ariaLabelledBy?: string;
}

export const EmbeddableConversationHeader: React.FC<EmbeddableConversationHeaderProps> = ({
  onClose,
  ariaLabelledBy,
}) => {
  const agentId = useAgentId();
  const { agent: currentAgent } = useResolvedAgent(agentId ?? undefined);
  const hasActiveConversation = useHasActiveConversation();
  const templateDisplay = useConversationTemplateDisplay();
  const threadParent = useThreadParent();
  const templateName = templateDisplay?.name;
  const templateIcon = templateDisplay?.icon;

  return (
    <div css={headerStyles}>
      <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
        <EuiFlexItem grow={false}>
          <EmbeddableMenuButton />
        </EuiFlexItem>
        {threadParent && <ThreadParentBackButton parent={threadParent} />}
      </EuiFlexGroup>

      {/* Center: title + agent subtitle — overflow hidden ensures nothing escapes the column */}
      <div css={centerColumnStyles}>
        {hasActiveConversation ? (
          <EmbeddableConversationTitle ariaLabelledBy={ariaLabelledBy} />
        ) : (
          <h4 id={ariaLabelledBy} css={newConversationTitleStyles}>
            {newConversationTitleLabel}
          </h4>
        )}
        {currentAgent && (
          <EuiText size="xs" color="subdued" css={subtitleStyles}>
            {currentAgent.name}
            {templateName && (
              <>
                {'/'}
                {templateIcon && <EuiIcon type={templateIcon} size="s" aria-hidden={true} />}
                {templateName}
              </>
            )}
          </EuiText>
        )}
      </div>

      {/* Right: kebab menu + close */}
      <EmbeddableConversationRightActions onClose={onClose} />
    </div>
  );
};
