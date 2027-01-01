/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiButton,
  EuiContextMenuItem,
  EuiContextMenuPanel,
  EuiPopover,
  useGeneratedHtmlId,
} from '@elastic/eui';
import type { LinkProps } from '@kbn/security-solution-navigation/links';
import { useOpenAgentChat } from './use_open_agent_chat';

interface SettingsOrChatButtonProps {
  label: string;
  settingsItem: {
    linkProps: LinkProps;
    label: string;
  };
  chatItem: {
    label: string;
    prompt: string;
  };
}

/**
 * An action that can be done in a settings page and, when the user can use Agent Builder, in the
 * chat: a menu offers both. Without the chat, it is a plain link to the settings page.
 */
export const SettingsOrChatButton: React.FC<SettingsOrChatButtonProps> = ({
  label,
  settingsItem,
  chatItem,
}) => {
  const { isAvailable: isChatAvailable, open: openChat } = useOpenAgentChat({
    prompt: chatItem.prompt,
    autoSend: true,
  });
  const [isOpen, setIsOpen] = useState(false);
  const popoverId = useGeneratedHtmlId();

  if (!isChatAvailable) {
    return (
      <EuiButton size="s" color="text" iconType="gear" {...settingsItem.linkProps}>
        {label}
      </EuiButton>
    );
  }

  return (
    <EuiPopover
      id={popoverId}
      aria-label={label}
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      panelPaddingSize="none"
      anchorPosition="downRight"
      button={
        <EuiButton
          size="s"
          color="text"
          iconType="chevronSingleDown"
          iconSide="right"
          onClick={() => setIsOpen((wasOpen) => !wasOpen)}
        >
          {label}
        </EuiButton>
      }
    >
      <EuiContextMenuPanel
        items={[
          <EuiContextMenuItem
            key="chat"
            icon="productAgent"
            onClick={() => {
              setIsOpen(false);
              openChat();
            }}
          >
            {chatItem.label}
          </EuiContextMenuItem>,
          <EuiContextMenuItem
            key="settings"
            icon="gear"
            {...settingsItem.linkProps}
            onClick={(event) => {
              setIsOpen(false);
              settingsItem.linkProps.onClick?.(event);
            }}
          >
            {settingsItem.label}
          </EuiContextMenuItem>,
        ]}
      />
    </EuiPopover>
  );
};
