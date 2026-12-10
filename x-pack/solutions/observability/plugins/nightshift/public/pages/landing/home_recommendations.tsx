/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import React from 'react';
import {
  EuiBadge,
  EuiButton,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiPanel,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../common/ebt_constants';
import { useKibana } from '../../hooks/use_kibana';
import { useInAppClick } from '../../components/ui/service_link';
import { useCopyInstructions } from '../../chat/use_copy_instructions';
import { AgentActionMenu } from '../../components/ui/agent_action_menu';
import { useAskNightshiftMessage } from '../knowledge/wiki/use_ask_nightshift';

/** What the Onboard a team card asks the agent. */
export const ONBOARD_TEAM_PROMPT = 'Help me onboard a team';

interface Card {
  id: string;
  icon: string;
  title: string;
  description: string;
  buttonLabel: string;
  buttonIcon?: string;
  action: string;
  href?: string;
  /** A magic button: the card offers the agent or instructions for a local harness. */
  agentMessage?: string;
  onClick?: () => void;
  badge?: string;
}

/** What next steps does Nightshift suggest, below everything Home shows about investigations. */
export function HomeRecommendations(): React.ReactElement {
  const { euiTheme } = useEuiTheme();
  const { application } = useKibana().services;
  const inAppClick = useInAppClick();
  const ask = useAskNightshiftMessage();
  const copy = useCopyInstructions();
  const urlFor = (path: string) => application.getUrlForApp(NIGHTSHIFT_APP_ID, { path });

  const cards: Card[] = [
    {
      id: 'automate',
      icon: 'timeline',
      title: i18n.translate('xpack.nightshift.homeRecommendations.automate.title', {
        defaultMessage: 'Automate investigations',
      }),
      description: i18n.translate('xpack.nightshift.homeRecommendations.automate.description', {
        defaultMessage: 'Configure automatic investigation of your alerts or Slack messages',
      }),
      badge: i18n.translate('xpack.nightshift.homeRecommendations.upNext', {
        defaultMessage: 'Up next',
      }),
      buttonLabel: i18n.translate('xpack.nightshift.homeRecommendations.automate.button', {
        defaultMessage: 'Set up an automation',
      }),
      action: NIGHTSHIFT_EBT_ACTIONS.VIEW_AUTOMATIONS,
      href: urlFor('/automations'),
    },
    {
      id: 'detect',
      icon: 'radar',
      title: i18n.translate('xpack.nightshift.homeRecommendations.detect.title', {
        defaultMessage: 'Automatically detect problems',
      }),
      description: i18n.translate('xpack.nightshift.homeRecommendations.detect.description', {
        defaultMessage:
          'Connect your data sources and Nightshift will find and prioritize the events worth your attention',
      }),
      buttonLabel: i18n.translate('xpack.nightshift.homeRecommendations.detect.button', {
        defaultMessage: 'Configure detection',
      }),
      action: NIGHTSHIFT_EBT_ACTIONS.CONFIGURE_DETECTION,
      href: urlFor('/detections/events'),
    },
    ...[
      {
        id: 'onboard',
        icon: 'users',
        title: i18n.translate('xpack.nightshift.homeRecommendations.onboard.title', {
          defaultMessage: 'Onboard a team',
        }),
        description: i18n.translate('xpack.nightshift.homeRecommendations.onboard.description', {
          defaultMessage: "Let Nightshift help get your team's systems set up",
        }),
        buttonLabel: i18n.translate('xpack.nightshift.homeRecommendations.onboard.button', {
          defaultMessage: 'Onboard a team',
        }),
        buttonIcon: 'sparkles',
        action: NIGHTSHIFT_EBT_ACTIONS.ONBOARD_TEAM,
        agentMessage: ONBOARD_TEAM_PROMPT,
      },
    ],
    {
      id: 'connectors',
      icon: 'plugs',
      title: i18n.translate('xpack.nightshift.homeRecommendations.connectors.title', {
        defaultMessage: 'Add more connectors',
      }),
      description: i18n.translate('xpack.nightshift.homeRecommendations.connectors.description', {
        defaultMessage:
          'The more visibility you give Elastic nightshift, the better its investigations get',
      }),
      buttonLabel: i18n.translate('xpack.nightshift.homeRecommendations.connectors.button', {
        defaultMessage: 'Manage connectors',
      }),
      action: NIGHTSHIFT_EBT_ACTIONS.VIEW_SETTINGS,
      href: urlFor('/settings'),
    },
  ];

  return (
    <section data-test-subj="nightshiftHomeRecommendations">
      <EuiTitle size="xs">
        <h2>
          {i18n.translate('xpack.nightshift.homeRecommendations.title', {
            defaultMessage: 'Recommendations',
          })}
        </h2>
      </EuiTitle>
      <div
        css={css`
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
          gap: ${euiTheme.size.base};
          margin-top: ${euiTheme.size.m};
        `}
      >
        {cards.map((card) => (
          <EuiPanel
            key={card.id}
            hasBorder
            hasShadow={false}
            paddingSize="l"
            data-test-subj={`nightshiftHomeRecommendation-${card.id}`}
          >
            <EuiFlexGroup direction="column" gutterSize="m" css={{ height: '100%' }}>
              <EuiFlexItem grow={false}>
                <EuiFlexGroup justifyContent="spaceBetween" alignItems="flexStart" gutterSize="s">
                  <EuiFlexItem grow={false}>
                    <div
                      css={css`
                        display: flex;
                        align-items: center;
                        justify-content: center;
                        width: ${euiTheme.size.xxl};
                        height: ${euiTheme.size.xxl};
                        border-radius: ${euiTheme.border.radius.medium};
                        background: ${euiTheme.colors.backgroundBaseSubdued};
                      `}
                    >
                      <EuiIcon type={card.icon} aria-hidden="true" />
                    </div>
                  </EuiFlexItem>
                  {card.badge && (
                    <EuiFlexItem grow={false}>
                      <EuiBadge color="hollow">{card.badge}</EuiBadge>
                    </EuiFlexItem>
                  )}
                </EuiFlexGroup>
              </EuiFlexItem>
              <EuiFlexItem grow>
                <EuiText size="s">
                  <strong>{card.title}</strong>
                  <p>{card.description}</p>
                </EuiText>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <div>
                  {card.agentMessage ? (
                    <AgentActionMenu
                      onTalk={ask ? () => ask(card.agentMessage!) : undefined}
                      onCopy={() => copy(card.agentMessage!, 'owners')}
                      button={(toggle) => (
                        <EuiButton
                          size="s"
                          iconType={card.buttonIcon}
                          onClick={toggle}
                          data-test-subj={`nightshiftHomeRecommendationButton-${card.id}`}
                          {...getEbtProps({
                            action: card.action,
                            element: NIGHTSHIFT_EBT_ELEMENTS.HOME_RECOMMENDATIONS,
                            detail: JSON.stringify({ card: card.id }),
                          })}
                        >
                          {card.buttonLabel}
                        </EuiButton>
                      )}
                    />
                  ) : (
                    <EuiButton
                      size="s"
                      iconType={card.buttonIcon}
                      href={card.href}
                      onClick={card.onClick ?? (card.href ? inAppClick(card.href) : undefined)}
                      data-test-subj={`nightshiftHomeRecommendationButton-${card.id}`}
                      {...getEbtProps({
                        action: card.action,
                        element: NIGHTSHIFT_EBT_ELEMENTS.HOME_RECOMMENDATIONS,
                        detail: JSON.stringify({ card: card.id }),
                      })}
                    >
                      {card.buttonLabel}
                    </EuiButton>
                  )}
                </div>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiPanel>
        ))}
      </div>
    </section>
  );
}
