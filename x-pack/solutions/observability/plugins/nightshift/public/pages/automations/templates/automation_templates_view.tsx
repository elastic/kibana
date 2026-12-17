/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { css } from '@emotion/react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiPanel,
  EuiText,
  EuiToolTip,
  useEuiTheme,
  useIsWithinMaxBreakpoint,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';
import { useKibana } from '../../../hooks/use_kibana';
import { ConnectionsPanel } from '../connections/connections_panel';
import { AUTOMATION_TEMPLATES, type AutomationTemplate } from './automation_templates';
import { TemplatesGallery } from './templates_gallery';

interface AutomationTemplatesViewProps {
  /** Called with the chosen template, or `undefined` to start from scratch. */
  onUseTemplate: (template: AutomationTemplate | undefined) => void;
  disabledReason?: string;
  header?: React.ReactNode;
}

const CHAT_PROMPT = i18n.translate('xpack.nightshift.automations.templates.chatPrompt', {
  defaultMessage:
    'Help me design a Nightshift automation. Ask what I want investigated and when it should run, then suggest the trigger, the instructions for the investigation agent and where to post the results.',
});

export const AutomationTemplatesView = ({
  onUseTemplate,
  disabledReason,
  header,
}: AutomationTemplatesViewProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const isNarrow = useIsWithinMaxBreakpoint('l');
  const { services } = useKibana();
  const { agentBuilder } = services;
  const [highlighted, setHighlighted] = useState<AutomationTemplate | undefined>();

  const scratchButton = (
    <EuiButton
      size="s"
      iconType="plus"
      isDisabled={Boolean(disabledReason)}
      onClick={() => onUseTemplate(undefined)}
      data-test-subj="nightshiftAutomationTemplatesStartFromScratch"
      {...getEbtProps({
        action: NIGHTSHIFT_EBT_ACTIONS.CREATE_AUTOMATION,
        element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_LIST,
        detail: 'scratch',
      })}
    >
      {i18n.translate('xpack.nightshift.automations.templates.startFromScratch', {
        defaultMessage: 'Start from scratch',
      })}
    </EuiButton>
  );

  return (
    <div
      data-test-subj="nightshiftAutomationTemplatesView"
      css={css`
        display: grid;
        grid-template-columns: ${isNarrow ? 'minmax(0, 1fr)' : 'minmax(0, 1fr) 340px'};
        gap: ${euiTheme.size.l};
        align-items: start;
      `}
    >
      <div>
        {header}
        <TemplatesGallery
          templates={AUTOMATION_TEMPLATES}
          onUseTemplate={onUseTemplate}
          onHighlight={setHighlighted}
          disabledReason={disabledReason}
        />
        <EuiPanel
          hasShadow={false}
          color="subdued"
          paddingSize="m"
          css={css`
            margin-block-start: ${euiTheme.size.l};
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            justify-content: space-between;
            gap: ${euiTheme.size.m};
          `}
        >
          <EuiText size="s">
            <strong>
              {i18n.translate('xpack.nightshift.automations.templates.customTitle', {
                defaultMessage: 'Need something different?',
              })}
            </strong>
            <EuiText size="xs" color="subdued">
              {i18n.translate('xpack.nightshift.automations.templates.customDescription', {
                defaultMessage: 'Build your own automation, or describe it and let the agent help.',
              })}
            </EuiText>
          </EuiText>
          <div
            css={css`
              display: flex;
              gap: ${euiTheme.size.s};
              flex-wrap: wrap;
            `}
          >
            {disabledReason ? (
              <EuiToolTip content={disabledReason}>{scratchButton}</EuiToolTip>
            ) : (
              scratchButton
            )}
            {agentBuilder && (
              <EuiButtonEmpty
                size="s"
                iconType="sparkles"
                onClick={() => agentBuilder.openChat({ initialMessage: CHAT_PROMPT })}
                data-test-subj="nightshiftAutomationTemplatesDescribeToAgent"
                {...getEbtProps({
                  action: NIGHTSHIFT_EBT_ACTIONS.OPEN_IN_CHAT,
                  element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_LIST,
                })}
              >
                {i18n.translate('xpack.nightshift.automations.templates.describeToAgent', {
                  defaultMessage: 'Describe it to the AI agent',
                })}
              </EuiButtonEmpty>
            )}
          </div>
        </EuiPanel>
      </div>
      <div
        css={css`
          position: ${isNarrow ? 'static' : 'sticky'};
          top: ${euiTheme.size.l};
        `}
      >
        <ConnectionsPanel highlight={highlighted?.requirements} />
      </div>
    </div>
  );
};
