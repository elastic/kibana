/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiPanel,
  EuiSpacer,
  EuiText,
} from '@elastic/eui';
import {
  UNIVERSAL_RULE_CREATE_OPTIONS,
  type UniversalRuleCreateOption,
  type UniversalRuleCreateOptionId,
} from './universal_rule_create_options';

export interface RuleCreateSearchOptionsPanelProps {
  onCreateEsqlRule: () => void;
  /** Omit to hide the threshold shortcut. */
  onCreateThresholdRule?: () => void;
  /** Omit to hide the sequence shortcut. */
  onBuildSequence?: () => void;
  /** Without Universal (v2) rule write privilege no shortcut is shown. */
  canWrite?: boolean;
}

const getOption = (id: UniversalRuleCreateOptionId) =>
  UNIVERSAL_RULE_CREATE_OPTIONS.find((option) => option.id === id);

interface ShortcutProps {
  readonly option: UniversalRuleCreateOption;
  readonly onClick: () => void;
  readonly 'data-test-subj': string;
}

const Shortcut = ({
  option: { iconType, title },
  onClick,
  'data-test-subj': dataTestSubj,
}: ShortcutProps) => (
  <EuiPanel element="button" paddingSize="s" onClick={onClick} data-test-subj={dataTestSubj}>
    <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
      <EuiFlexItem grow={false}>
        <EuiIcon type={iconType} aria-hidden={true} />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiText size="s">
          <strong>{title}</strong>
        </EuiText>
      </EuiFlexItem>
    </EuiFlexGroup>
  </EuiPanel>
);

/**
 * Options shown below the create rule search: builder shortcuts and the ES|QL link.
 * Replaces the card layout of `RuleCreateOptionsPanel` when the host opts in to the search.
 */
export const RuleCreateSearchOptionsPanel = ({
  onCreateEsqlRule,
  onCreateThresholdRule,
  onBuildSequence,
  canWrite = true,
}: RuleCreateSearchOptionsPanelProps) => {
  if (!canWrite) {
    return null;
  }

  const threshold = getOption('threshold');
  const sequence = getOption('sequence');
  const esql = getOption('esql');
  const hasBuilderShortcuts = Boolean(onCreateThresholdRule || onBuildSequence);

  return (
    <div data-test-subj="ruleCreateSearchOptionsPanel">
      {hasBuilderShortcuts ? (
        <EuiFlexGroup gutterSize="s" responsive={false} wrap>
          {threshold && onCreateThresholdRule ? (
            <EuiFlexItem grow={false}>
              <Shortcut
                option={threshold}
                onClick={onCreateThresholdRule}
                data-test-subj="ruleCreateShortcutThreshold"
              />
            </EuiFlexItem>
          ) : null}
          {sequence && onBuildSequence ? (
            <EuiFlexItem grow={false}>
              <Shortcut
                option={sequence}
                onClick={onBuildSequence}
                data-test-subj="ruleCreateShortcutSequence"
              />
            </EuiFlexItem>
          ) : null}
        </EuiFlexGroup>
      ) : null}
      {esql ? (
        <>
          <EuiSpacer size="s" />
          <EuiButtonEmpty
            size="s"
            flush="left"
            iconType={esql.iconType}
            onClick={onCreateEsqlRule}
            data-test-subj="ruleCreateShortcutEsql"
          >
            {esql.title}
          </EuiButtonEmpty>
        </>
      ) : null}
    </div>
  );
};
