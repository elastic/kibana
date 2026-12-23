/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/*
 * Design exploration only, see `mock_setup.ts`. The rows copy the look of `ConnectorTypeRow` in
 * `components/entities/sandbox_connector/add_connector_flyout.tsx`: a type per row, existing
 * connectors inside it to enable, and "Create connector" on the right.
 */

import React, { useEffect, useState } from 'react';
import { css } from '@emotion/react';
import {
  EuiAccordion,
  EuiBadge,
  EuiButton,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiPanel,
  EuiSpacer,
  EuiText,
  useEuiShadow,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import type { MockConnections } from './mock_setup';

const TypeRow = ({
  iconType,
  name,
  detail,
  isConnected,
  isDisabled,
  initialIsOpen,
  action,
  children,
}: {
  iconType: string;
  name: string;
  detail: string;
  isConnected: boolean;
  isDisabled: boolean;
  initialIsOpen: boolean;
  action?: React.ReactNode;
  children?: React.ReactNode;
}) => {
  const { euiTheme } = useEuiTheme();
  const plateShadow = useEuiShadow('xs');
  const accordionId = useGeneratedHtmlId({ prefix: 'nightshiftSetupDesignTool' });
  const hasContent = children != null && !isDisabled;
  const [isOpen, setIsOpen] = useState(initialIsOpen);

  // A row opens when it gets something to show, such as a connector that was just created.
  useEffect(() => setIsOpen(initialIsOpen), [initialIsOpen]);

  return (
    <EuiPanel hasBorder hasShadow={false} paddingSize="m">
      <EuiAccordion
        id={accordionId}
        arrowDisplay="left"
        isDisabled={!hasContent}
        forceState={hasContent && isOpen ? 'open' : 'closed'}
        onToggle={setIsOpen}
        buttonContent={
          <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false}>
            <EuiFlexItem grow={false}>
              <div
                aria-hidden={true}
                css={css`
                  display: flex;
                  align-items: center;
                  justify-content: center;
                  width: 40px;
                  height: 40px;
                  border-radius: ${euiTheme.size.s};
                  background: ${euiTheme.colors.backgroundBasePlain};
                  ${plateShadow}
                `}
              >
                <EuiIcon type={iconType} size="m" aria-hidden={true} />
              </div>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
                <EuiFlexItem grow={false}>
                  <EuiText size="s">
                    <strong>{name}</strong>
                  </EuiText>
                </EuiFlexItem>
                {isConnected && (
                  <EuiFlexItem grow={false}>
                    <EuiBadge color="success" iconType="check">
                      Connected
                    </EuiBadge>
                  </EuiFlexItem>
                )}
              </EuiFlexGroup>
              <EuiText size="xs" color="subdued">
                {detail}
              </EuiText>
            </EuiFlexItem>
          </EuiFlexGroup>
        }
        extraAction={action}
      >
        {hasContent && (
          <>
            <EuiSpacer size="s" />
            {children}
          </>
        )}
      </EuiAccordion>
    </EuiPanel>
  );
};

const InnerRow = ({ label, action }: { label: React.ReactNode; action: React.ReactNode }) => {
  const { euiTheme } = useEuiTheme();
  return (
    <li
      css={css`
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: ${euiTheme.size.s};
        padding: ${euiTheme.size.xs} 0 ${euiTheme.size.xs} ${euiTheme.size.l};
        border-top: ${euiTheme.border.thin};
      `}
    >
      <EuiText size="s">{label}</EuiText>
      {action}
    </li>
  );
};

const innerListStyles = css`
  list-style: none;
  margin: 0;
  padding: 0;
`;

const pluralConnectors = (count: number) => (count === 1 ? '1 connector' : `${count} connectors`);

/**
 * The tools the user connects: GitHub (enable an existing connector or create one) and Slack.
 * `isLocked` is the state before the setup has run, where nothing can be connected yet.
 */
export const ConnectTools = ({
  connections: { github, slack },
  isLocked = false,
}: {
  connections: MockConnections;
  isLocked?: boolean;
}) => {
  const githubEnabled = github.connectors.filter(({ enabled }) => enabled).length;
  const githubDetail =
    github.connectors.length === 0
      ? 'Lets Nightshift read PRs, releases and commits. No connector yet.'
      : githubEnabled > 0
        ? `${githubEnabled} of ${pluralConnectors(github.connectors.length)} enabled for Nightshift`
        : `${pluralConnectors(github.connectors.length)} in this space. Enable one or create a new one.`;

  const slackUnavailable = slack.status === 'unavailable';
  const slackConnected = slack.status === 'connected';
  const slackDetail = slackUnavailable
    ? 'Slack is not available in this deployment yet.'
    : slackConnected
      ? slack.hasAutomation
        ? 'Nightshift posts what it finds to #ops-incidents'
        : 'Workspace connected. Add an automation to post what Nightshift finds.'
      : 'Lets Nightshift post what it finds and take questions in a channel.';

  return (
    <EuiFlexGroup direction="column" gutterSize="s">
      <EuiFlexItem grow={false}>
        <TypeRow
          iconType="logoGithub"
          name="GitHub"
          detail={githubDetail}
          isConnected={githubEnabled > 0}
          isDisabled={isLocked}
          initialIsOpen={github.connectors.length > 0}
          action={
            <EuiButton
              size="s"
              color="text"
              iconType="plus"
              isDisabled={isLocked}
              onClick={github.create}
            >
              Create connector
            </EuiButton>
          }
        >
          {github.connectors.length > 0 && (
            <ul css={innerListStyles}>
              {github.connectors.map((connector) => (
                <InnerRow
                  key={connector.id}
                  label={connector.name}
                  action={
                    connector.enabled ? (
                      <EuiButtonEmpty
                        size="s"
                        color="success"
                        iconType="check"
                        onClick={() => github.toggle(connector.id)}
                      >
                        Enabled
                      </EuiButtonEmpty>
                    ) : (
                      <EuiButtonEmpty size="s" onClick={() => github.toggle(connector.id)}>
                        Enable
                      </EuiButtonEmpty>
                    )
                  }
                />
              ))}
            </ul>
          )}
        </TypeRow>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <TypeRow
          iconType="logoSlack"
          name="Slack"
          detail={slackDetail}
          isConnected={slackConnected && slack.hasAutomation}
          isDisabled={isLocked || slackUnavailable}
          initialIsOpen={slackConnected}
          action={
            slackUnavailable || slackConnected ? undefined : (
              <EuiButton
                size="s"
                color="text"
                iconType="plus"
                isDisabled={isLocked}
                onClick={slack.connect}
              >
                Connect Slack
              </EuiButton>
            )
          }
        >
          {slackConnected && (
            <ul css={innerListStyles}>
              <InnerRow
                label="Post investigation results to a channel"
                action={
                  slack.hasAutomation ? (
                    <EuiButtonEmpty size="s" color="success" iconType="check">
                      Automation created
                    </EuiButtonEmpty>
                  ) : (
                    <EuiButtonEmpty size="s" iconType="bell" onClick={slack.createAutomation}>
                      Create automation
                    </EuiButtonEmpty>
                  )
                }
              />
            </ul>
          )}
        </TypeRow>
      </EuiFlexItem>
      {!isLocked && (
        <EuiFlexItem grow={false}>
          <EuiText size="xs">
            <EuiLink href="#">Browse all connectors</EuiLink>
          </EuiText>
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  );
};
