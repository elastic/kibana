/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import {
  EuiButton,
  EuiIcon,
  EuiPanel,
  EuiText,
  EuiToolTip,
  useEuiShadow,
  useEuiTheme,
  type IconType,
} from '@elastic/eui';
import { getEbtProps, type EbtClickAttrs } from '@kbn/ebt-click';

interface SourceCardAction {
  label: string;
  icon: IconType;
  onClick: () => void;
  disabledReason?: string;
  'data-test-subj'?: string;
  ebt?: EbtClickAttrs;
}

export function SourceCard({
  icon,
  mark,
  title,
  description,
  badge,
  action,
  actionNode,
  status,
  compact = false,
  'data-test-subj': dataTestSubj,
}: {
  icon?: IconType;
  mark?: React.ReactNode;
  title: string;
  description?: string;
  badge?: React.ReactNode;
  action?: SourceCardAction;
  actionNode?: React.ReactNode;
  /** A line under the action, e.g. how the source's scan is going. */
  status?: React.ReactNode;
  /** Smaller icon, one-line description and tighter spacing. */
  compact?: boolean;
  'data-test-subj'?: string;
}): React.ReactElement {
  const { euiTheme } = useEuiTheme();
  const plateShadow = useEuiShadow('xs');

  const cardStyles = css`
    height: 100%;
    display: flex;
    flex-direction: column;
    gap: ${compact ? euiTheme.size.s : euiTheme.size.m};
    border-radius: ${euiTheme.size.m};
  `;
  const plateRowStyles = css`
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: ${euiTheme.size.s};
  `;
  const plateStyles = css`
    display: flex;
    align-items: center;
    justify-content: center;
    width: ${compact ? '28px' : '40px'};
    height: ${compact ? '28px' : '40px'};
    border-radius: ${euiTheme.size.s};
    background: ${euiTheme.colors.backgroundBasePlain};
    color: ${euiTheme.colors.textHeading};
    ${plateShadow}
  `;
  const badgeStyles = css`
    flex: 0 0 auto;
    max-width: 50%;
  `;
  const titleStyles = css`
    font-weight: ${euiTheme.font.weight.semiBold};
  `;
  const titleRowStyles = css`
    display: flex;
    align-items: center;
    gap: ${euiTheme.size.s};
  `;
  const descriptionStyles = css`
    display: -webkit-box;
    -webkit-line-clamp: ${compact ? 1 : 2};
    -webkit-box-orient: vertical;
    overflow: hidden;
  `;
  const actionStyles = css`
    margin-top: auto;
    align-self: flex-start;
  `;

  const renderAction = (): React.ReactNode => {
    if (actionNode) return actionNode;
    if (!action) return null;
    const button = (
      <EuiButton
        size="s"
        color="text"
        iconType={action.icon}
        onClick={action.onClick}
        isDisabled={action.disabledReason !== undefined}
        aria-label={`${action.label} ${title}`}
        data-test-subj={action['data-test-subj']}
        {...(action.ebt && getEbtProps(action.ebt))}
      >
        {action.label}
      </EuiButton>
    );
    return action.disabledReason === undefined ? (
      button
    ) : (
      <EuiToolTip position="top" content={action.disabledReason}>
        {button}
      </EuiToolTip>
    );
  };

  return (
    <EuiPanel
      hasBorder
      hasShadow={false}
      paddingSize={compact ? 's' : 'm'}
      css={cardStyles}
      role="listitem"
      data-test-subj={dataTestSubj}
    >
      <div css={plateRowStyles}>
        {mark ?? (
          <div css={plateStyles} aria-hidden={true}>
            <EuiIcon type={icon ?? 'plugs'} size="m" aria-hidden={true} />
          </div>
        )}
        {badge ? <div css={badgeStyles}>{badge}</div> : null}
      </div>
      <div>
        <div css={titleRowStyles}>
          <EuiText size="s">
            <p css={titleStyles}>{title}</p>
          </EuiText>
        </div>
        {description ? (
          <EuiText size="xs" color="subdued">
            <p css={descriptionStyles}>{description}</p>
          </EuiText>
        ) : null}
      </div>
      {(action || actionNode) && <div css={actionStyles}>{renderAction()}</div>}
      {status}
    </EuiPanel>
  );
}
