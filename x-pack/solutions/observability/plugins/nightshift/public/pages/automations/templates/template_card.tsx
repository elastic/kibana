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
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiPanel,
  EuiText,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';
import { getRequirementName, REQUIREMENT_ICON } from '../connections/requirement_meta';
import type { AutomationTemplate } from './automation_templates';

const labels = {
  add: i18n.translate('xpack.nightshift.automations.templates.card.add', {
    defaultMessage: 'Automation',
  }),
  added: i18n.translate('xpack.nightshift.automations.templates.card.added', {
    defaultMessage: 'Added',
  }),
  customize: i18n.translate('xpack.nightshift.automations.templates.card.customize', {
    defaultMessage: 'Customize',
  }),
  addAriaLabel: (title: string) =>
    i18n.translate('xpack.nightshift.automations.templates.card.addAriaLabel', {
      defaultMessage: 'Add automation: {title}',
      values: { title },
    }),
};

interface TemplateCardProps {
  template: AutomationTemplate;
  onAdd: (template: AutomationTemplate) => void;
  onCustomize: (template: AutomationTemplate) => void;
  onHighlight?: (template: AutomationTemplate | undefined) => void;
  isAdded: boolean;
  isAdding: boolean;
  disabledReason?: string;
}

const RequirementTags = ({ template }: { template: AutomationTemplate }) => (
  <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap>
    {template.requirements.map((requirement, index) => (
      <React.Fragment key={requirement}>
        {index > 0 && (
          <EuiFlexItem grow={false}>
            <EuiText size="xs" color="subdued">
              ·
            </EuiText>
          </EuiFlexItem>
        )}
        <EuiFlexItem grow={false}>
          <EuiIcon type={REQUIREMENT_ICON[requirement]} size="s" aria-hidden={true} />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued">
            {getRequirementName(requirement)}
          </EuiText>
        </EuiFlexItem>
      </React.Fragment>
    ))}
  </EuiFlexGroup>
);

export const TemplateCard = ({
  template,
  onAdd,
  onCustomize,
  onHighlight,
  isAdded,
  isAdding,
  disabledReason,
}: TemplateCardProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const { id, title, description, iconType, triggerIconType, triggerSummary } = template;
  const isDisabled = Boolean(disabledReason);

  const addButton = isAdded ? (
    <EuiFlexGroup
      gutterSize="xs"
      alignItems="center"
      responsive={false}
      data-test-subj={`nightshiftAutomationTemplateAdded-${id}`}
    >
      <EuiFlexItem grow={false}>
        <EuiIcon type="checkCircleFill" color="success" aria-hidden={true} />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiText size="s" color="success">
          {labels.added}
        </EuiText>
      </EuiFlexItem>
    </EuiFlexGroup>
  ) : (
    <EuiButton
      size="s"
      color="text"
      iconType="plus"
      isLoading={isAdding}
      isDisabled={isDisabled}
      aria-label={labels.addAriaLabel(title)}
      onClick={() => onAdd(template)}
      data-test-subj={`nightshiftAutomationTemplateAdd-${id}`}
      {...getEbtProps({
        action: NIGHTSHIFT_EBT_ACTIONS.CREATE_AUTOMATION,
        element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_LIST,
        detail: id,
      })}
    >
      {labels.add}
    </EuiButton>
  );

  return (
    <EuiPanel
      hasShadow={false}
      hasBorder
      paddingSize="m"
      onMouseEnter={() => onHighlight?.(template)}
      data-test-subj={`nightshiftAutomationTemplate-${id}`}
      css={css`
        display: flex;
        flex-direction: column;
        height: 100%;
        transition: border-color ${euiTheme.animation.fast} ease-in-out;
        &:hover {
          border-color: ${euiTheme.colors.borderBasePlain};
        }
      `}
    >
      <EuiFlexGroup justifyContent="spaceBetween" alignItems="flexStart" responsive={false}>
        <EuiFlexItem grow={false}>
          <div
            css={css`
              width: ${euiTheme.size.xl};
              height: ${euiTheme.size.xl};
              display: flex;
              align-items: center;
              justify-content: center;
              border: ${euiTheme.border.thin};
              border-radius: ${euiTheme.border.radius.medium};
            `}
          >
            <EuiIcon type={iconType} aria-hidden={true} />
          </div>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <RequirementTags template={template} />
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiText
        size="s"
        css={css`
          margin-block-start: ${euiTheme.size.m};
        `}
      >
        <strong>{title}</strong>
      </EuiText>
      <EuiText
        size="xs"
        color="subdued"
        css={css`
          margin-block-start: ${euiTheme.size.xs};
          flex-grow: 1;
        `}
      >
        <p>{description}</p>
      </EuiText>
      <EuiFlexGroup
        gutterSize="xs"
        alignItems="center"
        responsive={false}
        css={css`
          margin-block: ${euiTheme.size.s} ${euiTheme.size.m};
        `}
      >
        <EuiFlexItem grow={false}>
          <EuiIcon type={triggerIconType} size="s" color="subdued" aria-hidden={true} />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued">
            {triggerSummary}
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
        <EuiFlexItem grow={false}>
          {isDisabled ? <EuiToolTip content={disabledReason}>{addButton}</EuiToolTip> : addButton}
        </EuiFlexItem>
        {!isDisabled && (
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="s"
              onClick={() => onCustomize(template)}
              data-test-subj={`nightshiftAutomationTemplateCustomize-${id}`}
              {...getEbtProps({
                action: NIGHTSHIFT_EBT_ACTIONS.CREATE_AUTOMATION,
                element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_LIST,
                detail: `customize:${id}`,
              })}
            >
              {labels.customize}
            </EuiButtonEmpty>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
    </EuiPanel>
  );
};
