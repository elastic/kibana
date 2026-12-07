/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo } from 'react';

import { css } from '@emotion/react';
import { EuiCallOut, EuiCodeBlock, EuiSpacer } from '@elastic/eui';

import { NewChat } from '@kbn/elastic-assistant';

import {
  type api_detection_engine_rule_monitoring_RuleExecutionStatus as RuleExecutionStatus,
  api_detection_engine_rule_monitoring_RuleExecutionStatusEnum as RuleExecutionStatusEnum,
} from '@kbn/security-solution-detection-common';
import { FormattedDate } from '../../../../common/components/formatted_date';

import * as i18n from './translations';
import { useAssistantAvailability } from '../../../../assistant/use_assistant_availability';
import { useAgentBuilderAvailability } from '../../../../agent_builder/hooks/use_agent_builder_availability';
import { NewAgentBuilderAttachment } from '../../../../agent_builder/components/new_agent_builder_attachment';
import { useAgentBuilderAttachment } from '../../../../agent_builder/hooks/use_agent_builder_attachment';
import {
  SecurityAgentBuilderAttachments,
  SECURITY_RULE_ATTACHMENT_ID,
} from '../../../../../common/constants';

interface RuleStatusFailedCallOutProps {
  ruleNameForChat: string;
  ruleName?: string | undefined;
  dataSources?: string[] | undefined;
  date: string;
  message: string;
  status?: RuleExecutionStatus | null;
}

const RuleStatusFailedCallOutComponent: React.FC<RuleStatusFailedCallOutProps> = ({
  ruleName,
  ruleNameForChat,
  dataSources,
  date,
  message,
  status,
}) => {
  const { hasAssistantPrivilege, isAssistantEnabled } = useAssistantAvailability();
  const { shouldBeDisplayed, color, title } = getPropsByStatus(status);
  const getPromptContext = useCallback(
    async () =>
      ruleName != null && dataSources != null
        ? `Rule name: ${ruleName}\nData sources: ${dataSources}\nError message: ${message}`
        : `Error message: ${message}`,
    [message, ruleName, dataSources]
  );

  const chatTitle = useMemo(() => {
    return `${ruleNameForChat} - ${title} ${date}`;
  }, [date, title, ruleNameForChat]);

  const { isAgentChatExperienceEnabled } = useAgentBuilderAvailability();
  const ruleAttachment = useMemo(
    () => ({
      attachmentId: SECURITY_RULE_ATTACHMENT_ID,
      attachmentType: SecurityAgentBuilderAttachments.rule,
      attachmentData: {
        text:
          ruleNameForChat != null && dataSources != null
            ? `Rule name: ${ruleNameForChat}\nData sources: ${dataSources}\nError message: ${message}`
            : `Error message: ${message}`,
        attachmentLabel: ruleNameForChat,
      },
      attachmentPrompt: i18n.ASK_ASSISTANT_USER_PROMPT,
    }),
    [message, ruleNameForChat, dataSources]
  );
  const { openAgentBuilderFlyout } = useAgentBuilderAttachment(ruleAttachment);

  if (!shouldBeDisplayed) {
    return null;
  }

  return (
    <div
      css={css`
        pre {
          margin-right: 24px; // Otherwise the copy button overlaps the scrollbar
          padding-inline-end: 0;
        }
      `}
    >
      <EuiCallOut
        title={
          <>
            {title} <FormattedDate value={date} fieldName="execution_summary.last_execution.date" />
          </>
        }
        color={color}
        iconType="warning"
        data-test-subj="ruleStatusFailedCallOut"
      >
        <EuiCodeBlock
          className="eui-fullWidth"
          paddingSize="none"
          isCopyable
          overflowHeight={96}
          transparentBackground
        >
          {message}
        </EuiCodeBlock>
        <>
          {isAgentChatExperienceEnabled ? (
            <NewAgentBuilderAttachment
              onClick={openAgentBuilderFlyout}
              color={color}
              telemetry={{
                pathway: 'rule_failure',
                attachments: ['rule'],
              }}
            />
          ) : (
            hasAssistantPrivilege && (
              <NewChat
                category="detection-rules"
                color={color}
                conversationTitle={chatTitle}
                description={i18n.ASK_ASSISTANT_DESCRIPTION}
                getPromptContext={getPromptContext}
                suggestedUserPrompt={i18n.ASK_ASSISTANT_USER_PROMPT}
                tooltip={i18n.ASK_ASSISTANT_TOOLTIP}
                isAssistantEnabled={isAssistantEnabled}
              >
                {i18n.ASK_ASSISTANT_ERROR_BUTTON}
              </NewChat>
            )
          )}
        </>
      </EuiCallOut>
      <EuiSpacer size="s" />
    </div>
  );
};

export const RuleStatusFailedCallOut = React.memo(RuleStatusFailedCallOutComponent);
RuleStatusFailedCallOut.displayName = 'RuleStatusFailedCallOut';

interface HelperProps {
  shouldBeDisplayed: boolean;
  color: 'danger' | 'warning';
  title: string;
}

const getPropsByStatus = (status: RuleExecutionStatus | null | undefined): HelperProps => {
  switch (status) {
    case RuleExecutionStatusEnum.failed:
      return {
        shouldBeDisplayed: true,
        color: 'danger',
        title: i18n.ERROR_CALLOUT_TITLE,
      };
    case RuleExecutionStatusEnum['partial failure']:
      return {
        shouldBeDisplayed: true,
        color: 'warning',
        title: i18n.PARTIAL_FAILURE_CALLOUT_TITLE,
      };
    default:
      return {
        shouldBeDisplayed: false,
        color: 'warning',
        title: '',
      };
  }
};
