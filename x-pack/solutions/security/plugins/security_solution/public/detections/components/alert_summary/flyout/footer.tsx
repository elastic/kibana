/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useMemo } from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiFlyoutFooter, EuiPanel } from '@elastic/eui';
import { NewChatByTitle } from '@kbn/elastic-assistant';
import { i18n } from '@kbn/i18n';
import { ALERT_RULE_NAME } from '@kbn/rule-data-utils';
import { TakeActionButton } from './components/take_action_button';
import { useEaseDetailsContext } from './context';
import { useBasicDataFromDetailsData } from '../../../../flyout_v2/shared/hooks/use_basic_data_from_details_data';
import { useAssistant } from '../../../../flyout_v2/document/main/hooks/use_assistant';
import { useAgentBuilderAvailability } from '../../../../agent_builder/hooks/use_agent_builder_availability';
import { NewAgentBuilderAttachment } from '../../../../agent_builder/components/new_agent_builder_attachment';
import { useAgentBuilderAttachment } from '../../../../agent_builder/hooks/use_agent_builder_attachment';
import { useAddToConversationActions } from '../../../../agent_builder/add_to_conversation/use_add_to_conversation_actions';
import { alertDraft } from '../../../../agent_builder/add_to_conversation/drafts';
import { getRawData } from '../../../../assistant/helpers';
import { stringifyEssentialAlertData } from '../../../../agent_builder/helpers';
import { SecurityAgentBuilderAttachments } from '../../../../../common/constants';
import { ALERT_ATTACHMENT_PROMPT } from '../../../../agent_builder/components/prompts';

export const ASK_AI_ASSISTANT = i18n.translate(
  'xpack.securitySolution.flyout.right.footer.askAIAssistant',
  {
    defaultMessage: 'Ask AI Assistant',
  }
);

export const FLYOUT_FOOTER_TEST_ID = 'ease-alert-flyout-footer';

const noop = () => {};

/**
 * Bottom section of the flyout that contains the take action button
 */
export const PanelFooter = memo(() => {
  const { dataFormattedForFieldBrowser, eventId, searchHit } = useEaseDetailsContext();
  const { isAlert } = useBasicDataFromDetailsData(dataFormattedForFieldBrowser);
  const { showAssistant, showAssistantOverlay } = useAssistant({
    dataFormattedForFieldBrowser,
    isAlert,
  });

  const { isAgentChatExperienceEnabled } = useAgentBuilderAvailability();

  const alertAttachment = useMemo(() => {
    const rawData = getRawData(dataFormattedForFieldBrowser ?? []);
    return {
      attachmentType: SecurityAgentBuilderAttachments.alert,
      attachmentData: {
        alert: stringifyEssentialAlertData(rawData),
        attachmentLabel: rawData[ALERT_RULE_NAME]?.[0],
      },
      attachmentPrompt: ALERT_ATTACHMENT_PROMPT,
    };
  }, [dataFormattedForFieldBrowser]);

  const { openAgentBuilderFlyout } = useAgentBuilderAttachment(alertAttachment);
  const titleHint = alertAttachment.attachmentData.attachmentLabel ?? eventId;
  const { openAddToChat, addToConversationModal } = useAddToConversationActions({
    onMenuItemClick: noop,
    titleHint,
    getDrafts: () => [alertDraft({ id: eventId, index: searchHit._index, label: titleHint })],
    onCurrentChat: openAgentBuilderFlyout,
  });

  return (
    <EuiFlyoutFooter data-test-subj={FLYOUT_FOOTER_TEST_ID}>
      <EuiPanel color="transparent">
        <EuiFlexGroup justifyContent="flexEnd" alignItems="center">
          <EuiFlexItem grow={false}>
            {isAgentChatExperienceEnabled && (
              <>
                <NewAgentBuilderAttachment
                  onClick={openAddToChat}
                  telemetry={{
                    pathway: 'alerts_flyout',
                    attachments: ['alert'],
                  }}
                />
                {addToConversationModal}
              </>
            )}
            {showAssistant && !isAgentChatExperienceEnabled && (
              <NewChatByTitle showAssistantOverlay={showAssistantOverlay} text={ASK_AI_ASSISTANT} />
            )}
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <TakeActionButton />
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiPanel>
    </EuiFlyoutFooter>
  );
});

PanelFooter.displayName = 'PanelFooter';
