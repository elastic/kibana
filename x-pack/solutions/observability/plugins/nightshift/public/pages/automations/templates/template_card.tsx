/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import { EuiIcon, EuiPanel, EuiText, EuiToolTip, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';
import { RequirementLogos } from '../connections/requirement_logos';
import type { AutomationTemplate } from './automation_templates';

const USE_TEMPLATE_ATTRIBUTE = 'data-use-template';

interface TemplateCardProps {
  template: AutomationTemplate;
  onUse: (template: AutomationTemplate) => void;
  onHighlight?: (template: AutomationTemplate | undefined) => void;
  disabledReason?: string;
}

export const TemplateCard = ({
  template,
  onUse,
  onHighlight,
  disabledReason,
}: TemplateCardProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const { id, title, description, iconType, triggerIconType, triggerSummary, requirements } =
    template;
  const isDisabled = Boolean(disabledReason);

  const card = (
    <EuiPanel
      hasShadow={false}
      hasBorder
      paddingSize="m"
      onClick={isDisabled ? () => {} : () => onUse(template)}
      onMouseEnter={() => onHighlight?.(template)}
      onFocus={() => onHighlight?.(template)}
      aria-label={i18n.translate('xpack.nightshift.automations.templates.card.ariaLabel', {
        defaultMessage: 'Use template: {title}',
        values: { title },
      })}
      aria-disabled={isDisabled}
      data-test-subj={`nightshiftAutomationTemplate-${id}`}
      {...getEbtProps({
        action: NIGHTSHIFT_EBT_ACTIONS.CREATE_AUTOMATION,
        element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_LIST,
        detail: id,
      })}
      css={css`
        height: 100%;
        text-align: start;
        cursor: ${isDisabled ? 'not-allowed' : 'pointer'};
        opacity: ${isDisabled ? 0.6 : 1};
        transition: border-color ${euiTheme.animation.fast} ease-in-out,
          box-shadow ${euiTheme.animation.fast} ease-in-out;
        &:hover:not([aria-disabled='true']),
        &:focus-visible {
          border-color: ${euiTheme.colors.primary};
          box-shadow: 0 2px 8px ${euiTheme.colors.lightShade};
        }
        &:hover [${USE_TEMPLATE_ATTRIBUTE}],
        &:focus-visible [${USE_TEMPLATE_ATTRIBUTE}] {
          opacity: ${isDisabled ? 0 : 1};
        }
      `}
    >
      <div
        css={css`
          display: flex;
          gap: ${euiTheme.size.m};
          align-items: flex-start;
        `}
      >
        <div
          css={css`
            flex: 0 0 40px;
            height: 40px;
            display: flex;
            align-items: center;
            justify-content: center;
            border-radius: ${euiTheme.border.radius.medium};
            background-color: ${euiTheme.colors.backgroundBaseSubdued};
          `}
        >
          <EuiIcon type={iconType} size="m" aria-hidden="true" />
        </div>
        <div
          css={css`
            flex: 1;
            min-width: 0;
          `}
        >
          <EuiText size="s">
            <strong>{title}</strong>
          </EuiText>
          <EuiText size="xs" color="subdued">
            <p>{description}</p>
          </EuiText>
          <div
            css={css`
              display: flex;
              align-items: center;
              gap: ${euiTheme.size.xs};
              margin-block-start: ${euiTheme.size.s};
            `}
          >
            <EuiIcon type={triggerIconType} size="s" color="subdued" aria-hidden="true" />
            <EuiText size="xs" color="subdued">
              {triggerSummary}
            </EuiText>
            <EuiText
              size="xs"
              color="primary"
              {...{ [USE_TEMPLATE_ATTRIBUTE]: true }}
              css={css`
                margin-inline-start: auto;
                opacity: 0;
                transition: opacity ${euiTheme.animation.fast} ease-in-out;
              `}
            >
              {i18n.translate('xpack.nightshift.automations.templates.card.useTemplate', {
                defaultMessage: 'Use template',
              })}
            </EuiText>
          </div>
        </div>
        {requirements.length > 0 && (
          <div
            css={css`
              flex: 0 0 auto;
            `}
          >
            <RequirementLogos requirements={requirements} />
          </div>
        )}
      </div>
    </EuiPanel>
  );

  return isDisabled ? (
    <EuiToolTip
      content={disabledReason}
      anchorProps={{
        css: css`
          display: block;
          height: 100%;
        `,
      }}
    >
      {card}
    </EuiToolTip>
  ) : (
    card
  );
};
