/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiButtonEmpty,
  EuiCard,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiIcon,
  EuiImage,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import type { RuleTemplateResponse } from '@kbn/alerting-v2-schemas';
import { RulePresetsPanel } from '../rule_presets/rule_presets_panel';
import type { CreateOptionItem } from '../create_options';
import { CreateOptionsPanel } from '../create_options';
import { useRuleBuilderCreateOptions } from '../../hooks/use_rule_builder_create_options';
import {
  type AgentBuilderSkillsRequirements,
  useAreAgentBuilderSkillsAvailable,
  useAgentBuilderSkillsRequirements,
} from '../../hooks/use_are_agent_builder_skills_available';
import { experimentalBadgeLabel } from '../experimental_badge';
import rulesListEmptyIllustration from '../../assets/illustration-results-128.svg';

export interface LegacyRuleTypeItem {
  id: string;
  label: string;
  onClick: () => void;
  'data-test-subj'?: string;
}

interface RuleCreateOptionsPanelProps {
  onCreateEsqlRule: () => void;
  layout?: 'vertical' | 'horizontal';
  onCreateWithAgent: () => void;
  onCreateBuilderRule?: (type: string) => void;
  onBuildSequence?: () => void;
  /** Enables the "Start from a template" option, which lists the bundled rule templates. */
  onSelectPreset?: (preset: RuleTemplateResponse) => void;
  legacyRuleTypes?: LegacyRuleTypeItem[];
}

const ESQL_RULE_TITLE = i18n.translate(
  'xpack.alertingV2.ruleCreateOptionsPanel.createEsqlRuleTitle',
  { defaultMessage: 'ES|QL rule' }
);
const ESQL_RULE_DESCRIPTION = i18n.translate(
  'xpack.alertingV2.ruleCreateOptionsPanel.createWithEsqlDescription',
  { defaultMessage: 'Write your own ES|QL query and preview the results live.' }
);
const AI_AGENT_TITLE = i18n.translate(
  'xpack.alertingV2.ruleCreateOptionsPanel.createWithAiAgentTitle',
  { defaultMessage: 'With AI Agent' }
);
const AI_AGENT_DESCRIPTION = i18n.translate(
  'xpack.alertingV2.ruleCreateOptionsPanel.createWithAiAgentDescription',
  { defaultMessage: 'Set up an Alerting rule with the help of the AI Agent.' }
);
const CREATE_WITH_AGENT_MISSING_PRIVILEGE_TOOLTIP = i18n.translate(
  'xpack.alertingV2.ruleCreateOptions.createWithAgentMissingPrivilegeTooltip',
  {
    defaultMessage:
      'To create rules with the AI Agent, you need the "Agent Builder: Read" privilege.',
  }
);

/**
 * Builds the tooltip shown on the disabled "Create with agent" entry points. Returns `undefined`
 * when the skill is available (the option should then be enabled). Shared so all entry points
 * produce the same message.
 */
export const getCreateWithAgentTooltipText = ({
  hasAgentBuilderCapability,
}: AgentBuilderSkillsRequirements): string | undefined =>
  hasAgentBuilderCapability ? undefined : CREATE_WITH_AGENT_MISSING_PRIVILEGE_TOOLTIP;

const TEMPLATE_TITLE = i18n.translate('xpack.alertingV2.ruleCreateOptionsPanel.templateTitle', {
  defaultMessage: 'Start from a template',
});
const TEMPLATE_DESCRIPTION = i18n.translate(
  'xpack.alertingV2.ruleCreateOptionsPanel.templateDescription',
  {
    defaultMessage:
      'Ready-made rules with your space settings pre-filled. Edit before saving.',
  }
);
const TEMPLATE_BACK_LABEL = i18n.translate(
  'xpack.alertingV2.ruleCreateOptionsPanel.templateBackLabel',
  { defaultMessage: 'Back to rule types' }
);
const SEQUENCE_TITLE = i18n.translate('xpack.alertingV2.ruleCreateOptionsPanel.sequenceTitle', {
  defaultMessage: 'Build a sequence',
});
const SEQUENCE_DESCRIPTION = i18n.translate(
  'xpack.alertingV2.ruleCreateOptionsPanel.sequenceDescription',
  { defaultMessage: 'Chain rules to detect multi-step alert patterns.' }
);

const noop = () => undefined;

const SequenceTitleWithBadge = () => (
  <EuiFlexGroup gutterSize="s" responsive={false} alignItems="center">
    <EuiFlexItem grow={false}>{SEQUENCE_TITLE}</EuiFlexItem>
    <EuiFlexItem grow={false}>
      <EuiBadge color="hollow" data-test-subj="createSequenceRuleExperimentalBadge">
        {experimentalBadgeLabel}
      </EuiBadge>
    </EuiFlexItem>
  </EuiFlexGroup>
);

/** Applied to the EuiCard in the flyout layout when the option is disabled. */
const flyoutCardDisabledStyle = css({
  cursor: 'not-allowed',
  opacity: 0.5,
});

/** Rules list empty state — delegates to generic CreateOptionsPanel. */
const RuleCreateOptionsListEmptyState: React.FC<RuleCreateOptionsPanelProps> = ({
  onCreateEsqlRule,
  onCreateWithAgent,
  onCreateBuilderRule,
}) => {
  const builderOptions = useRuleBuilderCreateOptions();
  const areAgentBuilderSkillsAvailable = useAreAgentBuilderSkillsAvailable();
  const createWithAgentTooltipText = getCreateWithAgentTooltipText(
    useAgentBuilderSkillsRequirements()
  );
  const primaryItems = useMemo<CreateOptionItem[]>(
    () => [
      {
        id: 'create-esql-rule',
        iconType: 'productDiscover',
        title: ESQL_RULE_TITLE,
        description: ESQL_RULE_DESCRIPTION,
        onClick: onCreateEsqlRule,
        'data-test-subj': 'createEsqlRuleCard',
      },
      {
        id: 'create-with-agent',
        iconType: 'productAgent',
        title: AI_AGENT_TITLE,
        description: AI_AGENT_DESCRIPTION,
        onClick: onCreateWithAgent,
        disabled: !areAgentBuilderSkillsAvailable,
        tooltipText: createWithAgentTooltipText,
        'data-test-subj': 'createWithAgentCard',
      },
    ],
    [
      onCreateEsqlRule,
      onCreateWithAgent,
      areAgentBuilderSkillsAvailable,
      createWithAgentTooltipText,
    ]
  );

  const secondaryItems = useMemo<CreateOptionItem[]>(
    () =>
      builderOptions.map((option) => ({
        id: `create-${option.type}-rule`,
        iconType: option.iconType,
        title: option.title,
        description: option.description,
        onClick: () => onCreateBuilderRule?.(option.type),
        'data-test-subj': option.dataTestSubj,
      })),
    [builderOptions, onCreateBuilderRule]
  );

  return (
    <CreateOptionsPanel
      title={
        <h2 data-test-subj="ruleCreateOptionsEmptyStateTitle">
          <FormattedMessage
            id="xpack.alertingV2.ruleCreateOptionsPanel.emptyStateTitle"
            defaultMessage="No Universal rules yet. Let's get started!"
          />
        </h2>
      }
      icon={
        <EuiImage
          size="fullWidth"
          src={rulesListEmptyIllustration}
          alt=""
          data-test-subj="rulesListEmptyIllustration"
        />
      }
      items={primaryItems}
      secondaryItems={secondaryItems}
      secondaryLabel={
        <FormattedMessage
          id="xpack.alertingV2.ruleCreateOptionsPanel.orStartFromBuilderLabel"
          defaultMessage="or start from a builder"
        />
      }
      data-test-subj="ruleCreateOptionsPanel"
    />
  );
};

const RuleBuilderSectionDivider: React.FC = () => (
  <>
    <EuiSpacer size="l" />
    <EuiFlexGroup alignItems="center" gutterSize="m" responsive={false}>
      <EuiFlexItem>
        <EuiHorizontalRule margin="none" />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiText size="s" color="subdued">
          <FormattedMessage
            id="xpack.alertingV2.ruleCreateOptionsPanel.orStartFromBuilderLabel"
            defaultMessage="or start from a builder"
          />
        </EuiText>
      </EuiFlexItem>
      <EuiFlexItem>
        <EuiHorizontalRule margin="none" />
      </EuiFlexItem>
    </EuiFlexGroup>
    <EuiSpacer size="l" />
  </>
);

const LegacyRuleTypesSection: React.FC<{ items: LegacyRuleTypeItem[] }> = ({ items }) => {
  if (items.length === 0) return null;

  return (
    <>
      <EuiSpacer size="l" />
      <EuiTitle size="xs">
        <h3>
          <FormattedMessage
            id="xpack.alertingV2.ruleCreateOptionsPanel.legacyRuleTypesTitle"
            defaultMessage="Classic rule types"
          />
        </h3>
      </EuiTitle>
      <EuiSpacer size="m" />
      <EuiFlexGroup direction="column" gutterSize="s">
        {items.map((item) => (
          <EuiFlexItem key={item.id} grow={false}>
            <EuiPanel
              element="button"
              hasBorder={false}
              hasShadow={false}
              color="transparent"
              paddingSize="xs"
              onClick={item.onClick}
              data-test-subj={item['data-test-subj']}
            >
              <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
                <EuiFlexItem grow={false}>
                  <EuiIcon type="bell" size="m" color="subdued" aria-hidden={true} />
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiText size="s">{item.label}</EuiText>
                </EuiFlexItem>
              </EuiFlexGroup>
            </EuiPanel>
          </EuiFlexItem>
        ))}
      </EuiFlexGroup>
    </>
  );
};

/** Create-rule flyout — original card layout. */
const RuleCreateOptionsFlyoutPanel: React.FC<RuleCreateOptionsPanelProps> = ({
  onCreateEsqlRule,
  onCreateWithAgent,
  onCreateBuilderRule,
  onBuildSequence,
  onSelectPreset,
  legacyRuleTypes,
}) => {
  const builderOptions = useRuleBuilderCreateOptions();
  const [showPresets, setShowPresets] = useState(false);
  const areAgentBuilderSkillsAvailable = useAreAgentBuilderSkillsAvailable();
  const createWithAgentTooltipText = getCreateWithAgentTooltipText(
    useAgentBuilderSkillsRequirements()
  );
  const isAgentDisabled = !areAgentBuilderSkillsAvailable;
  const hasAgentTooltip = createWithAgentTooltipText !== undefined;
  const agentCard = (
    <EuiCard
      layout="horizontal"
      display="plain"
      titleElement="h3"
      titleSize="xs"
      hasBorder={true}
      aria-disabled={isAgentDisabled || undefined}
      css={isAgentDisabled ? flyoutCardDisabledStyle : undefined}
      title={AI_AGENT_TITLE}
      description={AI_AGENT_DESCRIPTION}
      onClick={isAgentDisabled ? noop : onCreateWithAgent}
      icon={<EuiIcon type="productAgent" color="text" size="l" aria-hidden={true} />}
      data-test-subj="createWithAgentCard"
    />
  );

  if (showPresets && onSelectPreset) {
    return (
      <>
        <EuiButtonEmpty
          iconType="chevronSingleLeft"
          flush="left"
          size="s"
          onClick={() => setShowPresets(false)}
          data-test-subj="rulePresetsBackButton"
        >
          {TEMPLATE_BACK_LABEL}
        </EuiButtonEmpty>
        <EuiSpacer size="s" />
        <RulePresetsPanel onSelectPreset={onSelectPreset} />
      </>
    );
  }

  return (
    <>
      <EuiFlexGroup direction="column" gutterSize="l">
        <EuiFlexItem>
          <EuiCard
            layout="horizontal"
            display="plain"
            titleElement="h3"
            titleSize="xs"
            hasBorder={true}
            title={ESQL_RULE_TITLE}
            description={ESQL_RULE_DESCRIPTION}
            onClick={onCreateEsqlRule}
            icon={<EuiIcon type="productDiscover" color="text" size="l" aria-hidden={true} />}
            data-test-subj="createEsqlRuleCard"
          />
        </EuiFlexItem>
        <EuiFlexItem>
          {hasAgentTooltip ? (
            <EuiToolTip content={createWithAgentTooltipText} display="block">
              {agentCard}
            </EuiToolTip>
          ) : (
            agentCard
          )}
        </EuiFlexItem>
        {onBuildSequence && (
          <EuiFlexItem>
            <EuiCard
              layout="horizontal"
              display="plain"
              titleElement="h3"
              titleSize="xs"
              hasBorder={true}
              title={<SequenceTitleWithBadge />}
              description={SEQUENCE_DESCRIPTION}
              onClick={onBuildSequence}
              icon={<EuiIcon type="branch" color="text" size="l" aria-hidden={true} />}
              data-test-subj="createSequenceRuleCard"
            />
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      {builderOptions.length > 0 || onSelectPreset ? <RuleBuilderSectionDivider /> : null}
      <EuiFlexGroup direction="column" gutterSize="l">
        {builderOptions.map((option) => (
          <EuiFlexItem key={option.type}>
            <EuiCard
              layout="horizontal"
              display="plain"
              titleElement="h3"
              titleSize="xs"
              hasBorder={true}
              title={option.title}
              description={option.description}
              onClick={() => onCreateBuilderRule?.(option.type)}
              icon={<EuiIcon type={option.iconType} color="text" size="l" aria-hidden={true} />}
              data-test-subj={option.dataTestSubj}
            />
          </EuiFlexItem>
        ))}
        {onSelectPreset && (
          <EuiFlexItem>
            <EuiCard
              layout="horizontal"
              display="plain"
              titleElement="h3"
              titleSize="xs"
              hasBorder={true}
              title={TEMPLATE_TITLE}
              description={TEMPLATE_DESCRIPTION}
              onClick={() => setShowPresets(true)}
              icon={<EuiIcon type="document" color="text" size="l" aria-hidden={true} />}
              data-test-subj="createFromTemplateCard"
            />
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      {legacyRuleTypes && <LegacyRuleTypesSection items={legacyRuleTypes} />}
    </>
  );
};

export const RuleCreateOptionsPanel: React.FC<RuleCreateOptionsPanelProps> = (props) => {
  const { layout = 'horizontal' } = props;
  const isVerticalLayout = layout === 'vertical';

  if (!isVerticalLayout) {
    return <RuleCreateOptionsListEmptyState {...props} />;
  }

  return <RuleCreateOptionsFlyoutPanel {...props} />;
};
