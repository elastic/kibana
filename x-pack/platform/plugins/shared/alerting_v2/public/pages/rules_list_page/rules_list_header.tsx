/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { EuiSpacer } from '@elastic/eui';
import { AppHeader } from '@kbn/app-header';
import type { AppHeaderMenu } from '@kbn/app-header';
import { CoreStart, useService } from '@kbn/core-di-browser';
import { useContentListPhase } from '@kbn/content-list-provider';
import { i18n } from '@kbn/i18n';
import { ALERTING_V2_RULES_TAB_ID } from '@kbn/alerting-v2-constants';
import { useHostTabs } from '../../application/tabs_context';
import {
  useAreAgentBuilderSkillsAvailable,
  useAgentBuilderSkillsRequirements,
} from '../../hooks/use_are_agent_builder_skills_available';
import { useV2RulesTabNewBadge } from '../../hooks/use_v2_rules_tab_new_badge';
import { getCreateWithAgentTooltipText } from '../../components/rule_create_options/rule_create_options_panel';

const RULES_LIST_PAGE_TITLE = i18n.translate('xpack.alertingV2.rulesList.pageTitle', {
  defaultMessage: 'Rules',
});

const getRulesListMenu = ({
  onCreateRule,
  onCreateEsqlRule,
  onCreateWithAgent,
  createWithAgentDisabled,
  createWithAgentTooltipText,
}: {
  onCreateRule: () => void;
  onCreateEsqlRule: () => void;
  onCreateWithAgent: () => void;
  createWithAgentDisabled?: boolean;
  createWithAgentTooltipText?: string;
}): AppHeaderMenu => ({
  primaryActionItem: {
    id: 'createRule',
    label: i18n.translate('xpack.alertingV2.rulesList.createRuleButton', {
      defaultMessage: 'Create rule',
    }),
    iconType: 'plusCircle',
    run: onCreateRule,
    testId: 'createRuleButton',
    popoverTestId: 'createRulePopoverPanel',
    splitButtonProps: {
      iconType: 'chevronSingleDown',
      secondaryButtonAriaLabel: i18n.translate('xpack.alertingV2.rulesList.createRuleMoreOptions', {
        defaultMessage: 'More create options',
      }),
      items: [
        {
          id: 'createEsqlRule',
          label: i18n.translate('xpack.alertingV2.rulesList.createEsqlRuleButton', {
            defaultMessage: 'Create ES|QL rule',
          }),
          iconType: 'productDiscover',
          order: 0,
          run: onCreateEsqlRule,
          testId: 'createEsqlRuleButton',
        },
        {
          id: 'createWithAgent',
          label: i18n.translate('xpack.alertingV2.rulesList.createWithAgentButton', {
            defaultMessage: 'Create with agent',
          }),
          iconType: 'sparkles' as const,
          order: 1,
          run: onCreateWithAgent,
          testId: 'createWithAgentButton',
          disableButton: createWithAgentDisabled,
          tooltipContent: createWithAgentTooltipText,
        },
      ],
    },
  },
});

export interface RulesListHeaderProps {
  canWrite: boolean;
  onCreateRule: () => void;
  onCreateEsqlRule: () => void;
  onCreateWithAgent: () => void;
}

/**
 * App header that reads Content List phase so the create menu stays hidden
 * during the true empty state (create options live in that empty state).
 * Must render under {@link ContentListProvider}.
 */
export const RulesListHeader = ({
  canWrite,
  onCreateRule,
  onCreateEsqlRule,
  onCreateWithAgent,
}: RulesListHeaderProps) => {
  const phase = useContentListPhase();
  const showHeaderMenu = canWrite && phase !== 'empty' && phase !== 'initialLoad';

  const { links } = useService(CoreStart('docLinks'));
  const hostTabs = useHostTabs();
  const createWithAgentDisabled = !useAreAgentBuilderSkillsAvailable();
  const createWithAgentTooltipText = getCreateWithAgentTooltipText(
    useAgentBuilderSkillsRequirements()
  );

  // Host tabs own the strip. Do not persist on unmount here — this header unmounts
  // for rule details while still in Universal.
  // App-leave persist lives on RulesApp / Observability shell (`persistOnUnmount: true`).
  const isUniversalSelected =
    hostTabs?.find((tab) => tab.id === ALERTING_V2_RULES_TAB_ID)?.isSelected ?? true;
  useV2RulesTabNewBadge(isUniversalSelected, {
    persistOnUnmount: false,
  });

  const headerMenu = useMemo(
    () =>
      showHeaderMenu
        ? getRulesListMenu({
            onCreateRule,
            onCreateEsqlRule,
            onCreateWithAgent,
            createWithAgentDisabled,
            createWithAgentTooltipText,
          })
        : undefined,
    [
      showHeaderMenu,
      onCreateRule,
      onCreateEsqlRule,
      onCreateWithAgent,
      createWithAgentDisabled,
      createWithAgentTooltipText,
    ]
  );

  return (
    <>
      <AppHeader
        title={RULES_LIST_PAGE_TITLE}
        tabs={hostTabs}
        spacing="bleed"
        menu={headerMenu}
        docLink={links.alerting.viewManageRules}
      />
      <EuiSpacer size="m" />
    </>
  );
};
