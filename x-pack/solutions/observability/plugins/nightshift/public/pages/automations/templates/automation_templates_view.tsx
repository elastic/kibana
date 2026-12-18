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
  EuiFlexGroup,
  EuiFlexItem,
  EuiToolTip,
  useEuiTheme,
  useIsWithinMaxBreakpoint,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';
import { useKibana } from '../../../hooks/use_kibana';
import { ConnectionsPanel } from '../connections/connections_panel';
import type { ConnectionState } from '../connections/types';
import { useAutomationConnections } from '../connections/use_automation_connections';
import { AUTOMATION_TEMPLATES, type AutomationTemplate } from './automation_templates';
import { TemplatesGallery } from './templates_gallery';

interface AutomationTemplatesViewProps {
  /** Called with the chosen template, or `undefined` to start from scratch. */
  onUseTemplate: (template: AutomationTemplate | undefined) => void;
  disabledReason?: string;
  header?: React.ReactNode;
  /** `top` puts the connections above the templates, for pages where they share the width. */
  connectionsPlacement?: 'side' | 'top';
}

const CHAT_PROMPT = i18n.translate('xpack.nightshift.automations.templates.chatPrompt', {
  defaultMessage:
    'Help me design a Nightshift automation. Ask what I want investigated and when it should run, then suggest the trigger, the instructions for the investigation agent and where to post the results.',
});

const needsSetup = ({ status }: ConnectionState): boolean =>
  status === 'disconnected' || status === 'needsChannels';

export const AutomationTemplatesView = ({
  onUseTemplate,
  disabledReason,
  header,
  connectionsPlacement = 'side',
}: AutomationTemplatesViewProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const isNarrow = useIsWithinMaxBreakpoint('l');
  const { agentBuilder } = useKibana().services;
  const { slack, github } = useAutomationConnections();
  const [highlighted, setHighlighted] = useState<AutomationTemplate | undefined>();
  const needsConnections = needsSetup(slack) || needsSetup(github);
  const showConnectionsOnTop = needsConnections && connectionsPlacement === 'top';
  const showConnections = needsConnections && !showConnectionsOnTop;

  const scratchButton = (
    <EuiButtonEmpty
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
    </EuiButtonEmpty>
  );

  return (
    <div data-test-subj="nightshiftAutomationTemplatesView">
      {header}
      {showConnectionsOnTop && (
        <div
          css={css`
            margin-block-end: ${euiTheme.size.m};
          `}
        >
          <ConnectionsPanel highlight={highlighted?.requirements} direction="row" />
        </div>
      )}
      <div
        css={css`
          display: grid;
          grid-template-columns: ${
            showConnections && !isNarrow ? 'minmax(0, 1fr) 320px' : 'minmax(0, 1fr)'
          };
          gap: ${euiTheme.size.l};
          align-items: start;
        `}
      >
        <div>
          <TemplatesGallery
            templates={AUTOMATION_TEMPLATES}
            columns={showConnections ? 2 : 4}
            onUseTemplate={onUseTemplate}
            onHighlight={setHighlighted}
            disabledReason={disabledReason}
          />
          <EuiFlexGroup
            justifyContent="center"
            gutterSize="s"
            responsive={false}
            wrap
            css={css`
              margin-block-start: ${euiTheme.size.l};
            `}
          >
            {agentBuilder && (
              <EuiFlexItem grow={false}>
                <EuiButton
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
                    defaultMessage: 'Automate with the AI agent',
                  })}
                </EuiButton>
              </EuiFlexItem>
            )}
            <EuiFlexItem grow={false}>
              {disabledReason ? (
                <EuiToolTip content={disabledReason}>{scratchButton}</EuiToolTip>
              ) : (
                scratchButton
              )}
            </EuiFlexItem>
          </EuiFlexGroup>
        </div>
        {showConnections && (
          <div
            css={css`
              position: ${isNarrow ? 'static' : 'sticky'};
              top: ${euiTheme.size.l};
            `}
          >
            <ConnectionsPanel highlight={highlighted?.requirements} />
          </div>
        )}
      </div>
    </div>
  );
};
