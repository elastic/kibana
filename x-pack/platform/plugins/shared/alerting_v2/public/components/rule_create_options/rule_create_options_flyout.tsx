/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo } from 'react';
import {
  EuiBadge,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiSpacer,
  EuiTitle,
  EuiToolTip,
} from '@elastic/eui';
import type { EuiFlyoutProps } from '@elastic/eui';
import type { RuleTemplateResponse } from '@kbn/alerting-v2-schemas';
import {
  STACKED_FLYOUT_MIN_WIDTH,
  STACKED_FLYOUT_SIZE,
  useEuiFlyoutReregister,
} from '@kbn/alerting-v2-rule-form';
import { i18n } from '@kbn/i18n';
import { useUnifiedRuleCreationEnabled } from '../../hooks/use_unified_rule_creation_enabled';
import { RuleCreateOptionsPanel, type LegacyRuleTypeItem } from './rule_create_options_panel';
import { RuleCreateSearchContainer } from './rule_create_search_container';

const FLYOUT_TITLE_ID = 'ruleCreateOptionsFlyoutTitle';
const CLOSE_LABEL = i18n.translate('xpack.alertingV2.ruleCreateOptionsFlyout.close', {
  defaultMessage: 'Close',
});
const CREATE_RULE_TITLE = i18n.translate('xpack.alertingV2.ruleCreateOptionsFlyout.title', {
  defaultMessage: 'Create rule',
});
const UNIVERSAL_BADGE_LABEL = i18n.translate(
  'xpack.alertingV2.ruleCreateOptionsFlyout.universalBadge',
  {
    defaultMessage: 'Universal',
  }
);

export interface RuleCreateOptionsFlyoutProps {
  onClose: () => void;
  onCreateEsqlRule: () => void;
  onCreateWithAgent: () => void;
  onCreateBuilderRule?: (type: string) => void;
  onBuildSequence?: () => void;
  onSelectTemplate?: (template: RuleTemplateResponse) => void;
  legacyRuleTypes?: LegacyRuleTypeItem[];
  /**
   * Shared EUI flyout history key. When set, this flyout is the first entry of a stacked
   * create session (`overlay` + `session="start"`) so Back from the authoring flyout returns here.
   */
  historyKey?: EuiFlyoutProps['historyKey'];
  /**
   * When the authoring form is stacked on this picker, EUI cascades (and the menu close,
   * which unregisters this flyout first) must remount it so the form can still confirm.
   * Cascades while the form is not open dismiss the picker.
   */
  retainOnCascade?: boolean;
  /**
   * Shows the create rule search with the builder shortcuts, instead of the option cards, when the
   * unified rule creation flag is on. Omit to render the option cards only.
   */
  showSearch?: boolean;
}

export const RuleCreateOptionsFlyout = ({
  onClose,
  onCreateEsqlRule,
  onCreateWithAgent,
  onCreateBuilderRule,
  onBuildSequence,
  onSelectTemplate,
  legacyRuleTypes,
  historyKey,
  retainOnCascade = false,
  showSearch = false,
}: RuleCreateOptionsFlyoutProps) => {
  const isStacked = historyKey !== undefined;
  const isUnifiedRuleCreationEnabled = useUnifiedRuleCreationEnabled();
  const hasSearchLayout = showSearch && isUnifiedRuleCreationEnabled;
  const { flyoutKey, reregister } = useEuiFlyoutReregister();

  const onCreateThresholdRule = useMemo(
    () => (onCreateBuilderRule ? () => onCreateBuilderRule('threshold') : undefined),
    [onCreateBuilderRule]
  );

  // Session name for Back/history. EUI hides this title, so the header is what users see.
  const sessionMenuProps: EuiFlyoutProps['flyoutMenuProps'] = isStacked
    ? { title: CREATE_RULE_TITLE }
    : undefined;
  // In the search layout the menu also owns maximize and close.
  const flyoutMenuProps: EuiFlyoutProps['flyoutMenuProps'] = hasSearchLayout
    ? { ...sessionMenuProps, showMaximizeButton: true }
    : sessionMenuProps;

  const handleFlyoutClose: EuiFlyoutProps['onClose'] = useCallback(
    (_event, meta) => {
      const retain = isStacked && retainOnCascade;
      if (meta?.reason === 'navigation-cascade') {
        /*
         * The form's X calls closeAllFlyouts() before it decides to confirm, which
         * unregisters this picker. Stay mounted only while that form is still open.
         * Any other cascade dismisses the picker.
         */
        if (retain) {
          reregister();
          return;
        }
        onClose();
        return;
      }
      /*
       * Escape already unregistered this flyout. Remount when the form is open
       * so it can confirm, then let the parent run that confirm. The header
       * close button calls `onClose` directly and does not come through here.
       */
      if (retain) {
        reregister();
      }
      onClose();
    },
    [isStacked, onClose, retainOnCascade, reregister]
  );

  return (
    <EuiFlyout
      key={flyoutKey}
      type={isStacked ? 'overlay' : 'push'}
      size={isStacked ? STACKED_FLYOUT_SIZE : 's'}
      minWidth={isStacked ? STACKED_FLYOUT_MIN_WIDTH : undefined}
      session={isStacked ? 'start' : undefined}
      historyKey={historyKey}
      flyoutMenuProps={flyoutMenuProps}
      ownFocus
      hideCloseButton={true}
      onClose={handleFlyoutClose}
      aria-labelledby={FLYOUT_TITLE_ID}
      data-test-subj="ruleCreateOptionsFlyout"
      data-flyout-key={flyoutKey}
    >
      {hasSearchLayout ? null : (
        <EuiFlyoutHeader hasBorder>
          <EuiFlexGroup justifyContent="spaceBetween" alignItems="center" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
                <EuiFlexItem grow={false}>
                  <EuiTitle size="s" id={FLYOUT_TITLE_ID}>
                    <h2>{CREATE_RULE_TITLE}</h2>
                  </EuiTitle>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiBadge color="hollow" data-test-subj="ruleCreateOptionsFlyoutUniversalBadge">
                    {UNIVERSAL_BADGE_LABEL}
                  </EuiBadge>
                </EuiFlexItem>
              </EuiFlexGroup>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiToolTip content={CLOSE_LABEL} disableScreenReaderOutput>
                <EuiButtonIcon
                  iconType="cross"
                  color="text"
                  onClick={onClose}
                  aria-label={CLOSE_LABEL}
                  data-test-subj="ruleCreateOptionsFlyoutCloseButton"
                />
              </EuiToolTip>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlyoutHeader>
      )}
      <EuiFlyoutBody>
        {hasSearchLayout ? (
          <>
            <EuiTitle size="s" id={FLYOUT_TITLE_ID}>
              <h2>{CREATE_RULE_TITLE}</h2>
            </EuiTitle>
            <EuiSpacer size="l" />
            <RuleCreateSearchContainer
              onClose={onClose}
              onCreateEsqlRule={onCreateEsqlRule}
              onCreateThresholdRule={onCreateThresholdRule}
              onBuildSequence={onBuildSequence}
              onSelectTemplate={onSelectTemplate}
            />
          </>
        ) : (
          <RuleCreateOptionsPanel
            layout="vertical"
            onCreateEsqlRule={onCreateEsqlRule}
            onCreateWithAgent={onCreateWithAgent}
            onCreateBuilderRule={onCreateBuilderRule}
            onBuildSequence={onBuildSequence}
            legacyRuleTypes={legacyRuleTypes}
          />
        )}
      </EuiFlyoutBody>
    </EuiFlyout>
  );
};
