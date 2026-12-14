/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiHealth,
  EuiLoadingSpinner,
  EuiSpacer,
  EuiSwitch,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import type { GetRuleAiSearchStatusResponse } from '../../../../../common/api/detection_engine/rule_management';
import { UNAVAILABLE_REASONS } from '../rules_table/ai_search/translations';
import * as i18n from './translations';

const RuleAiSearchStatus = ({ status }: { status: GetRuleAiSearchStatusResponse }) => {
  if (status.first_sync_complete) {
    return (
      <EuiHealth color="success" data-test-subj="ruleAiSearchReady">
        {i18n.READY}
      </EuiHealth>
    );
  }
  if (status.first_sync_failed) {
    return (
      <EuiHealth color="danger" data-test-subj="ruleAiSearchIndexingFailed">
        {i18n.INDEXING_FAILED}
      </EuiHealth>
    );
  }
  return (
    <EuiFlexGroup
      gutterSize="s"
      alignItems="center"
      responsive={false}
      data-test-subj="ruleAiSearchIndexing"
    >
      <EuiFlexItem grow={false}>
        <EuiLoadingSpinner size="s" />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiText size="s">{i18n.INDEXING}</EuiText>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

interface RuleAiSearchSettingsProps {
  isShown: boolean;
  status: GetRuleAiSearchStatusResponse | undefined;
  checked: boolean;
  onChange: (checked: boolean) => void;
  isDisabled: boolean;
}

export const RuleAiSearchSettings = ({
  isShown,
  status,
  checked,
  onChange,
  isDisabled,
}: RuleAiSearchSettingsProps) => {
  if (!isShown) {
    return null;
  }
  return (
    <div data-test-subj="ruleAiSearchSettings">
      <EuiSpacer size="m" />
      <EuiTitle size="xxs">
        <h3>{i18n.SETTINGS_TITLE}</h3>
      </EuiTitle>
      <EuiSpacer size="s" />
      <EuiText size="s" color="subdued">
        <p>{i18n.SETTINGS_DESCRIPTION}</p>
      </EuiText>
      <EuiSpacer size="s" />
      <EuiFormRow
        helpText={
          status?.unavailable_reason ? UNAVAILABLE_REASONS[status.unavailable_reason] : undefined
        }
        data-test-subj="ruleAiSearchSwitchRow"
      >
        <EuiSwitch
          label={i18n.SETTINGS_SWITCH_LABEL}
          checked={checked}
          // Turning off stays possible when AI search cannot run, for example after a license change.
          disabled={isDisabled || !status || (status.unavailable_reason != null && !checked)}
          onChange={(event) => onChange(event.target.checked)}
          data-test-subj="ruleAiSearchSwitch"
        />
      </EuiFormRow>
      {checked && status?.enabled && (
        <>
          <EuiSpacer size="s" />
          <RuleAiSearchStatus status={status} />
        </>
      )}
      <EuiSpacer size="m" />
    </div>
  );
};
