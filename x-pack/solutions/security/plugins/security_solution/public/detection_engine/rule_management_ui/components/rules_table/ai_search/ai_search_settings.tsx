/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiButton,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiLink,
  EuiProgress,
  EuiSpacer,
  EuiSwitch,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import { RULE_AI_SEARCH_STALE_SYNC_MS } from '../../../../../../common/detection_engine/rule_management/ai_search';
import type { GetRuleAiSearchStatusResponse } from '../../../../../../common/api/detection_engine/rule_management';
import { FormattedRelativePreferenceDate } from '../../../../../common/components/formatted_date';
import { useAppToasts } from '../../../../../common/hooks/use_app_toasts';
import { useKibana } from '../../../../../common/lib/kibana';
import { useRuleAiSearchStatusQuery } from '../../../../rule_management/api/hooks/use_rule_ai_search_status_query';
import { useRunRuleAiSearchMutation } from '../../../../rule_management/api/hooks/use_run_rule_ai_search_mutation';
import { useToggleRuleAiSearchMutation } from '../../../../rule_management/api/hooks/use_toggle_rule_ai_search_mutation';
import * as i18n from './translations';

/** One line about the state of AI search in the space. */
const getStatusText = (status: GetRuleAiSearchStatusResponse | undefined): string | undefined => {
  if (!status) {
    return undefined;
  }
  if (status.gate.reason) {
    return i18n.GATE_REASON(status.gate.reason);
  }
  if (!status.enabled) {
    return i18n.STATUS_OFF;
  }
  if (status.firstSyncComplete) {
    return i18n.STATUS_READY;
  }
  return status.progress
    ? i18n.STATUS_SYNC(status.progress.indexed, status.progress.total)
    : i18n.STATUS_SYNC_STARTING;
};

/** The progress of a first sync or a rebuild, and the time of the last full sync. */
const StatusDetails = ({ status }: { status: GetRuleAiSearchStatusResponse }) => {
  const { firstSyncComplete, progress, lastSyncAt } = status;
  const isStale =
    lastSyncAt != null &&
    Date.now() - new Date(lastSyncAt).getTime() > RULE_AI_SEARCH_STALE_SYNC_MS;
  return (
    <>
      {!firstSyncComplete && progress && (
        <EuiProgress
          value={progress.indexed}
          max={Math.max(progress.total, 1)}
          size="s"
          data-test-subj="ruleAiSearchProgress"
        />
      )}
      {lastSyncAt && (
        <EuiText
          size="s"
          color={isStale ? 'warning' : 'subdued'}
          data-test-subj="ruleAiSearchLastSync"
        >
          <p>
            <FormattedMessage
              id="xpack.securitySolution.detectionEngine.rules.aiSearch.settings.lastSyncTime"
              defaultMessage="Last sync: {time}."
              values={{ time: <FormattedRelativePreferenceDate value={lastSyncAt} /> }}
            />
            {isStale && ` ${i18n.LAST_SYNC_STALE}`}
          </p>
        </EuiText>
      )}
    </>
  );
};

/** The AI search section of Rule settings. Its switch and button apply immediately. */
export const RuleAiSearchSettings = () => {
  const {
    services: { application },
  } = useKibana();
  const { addError } = useAppToasts();
  const { data: status, isLoading } = useRuleAiSearchStatusQuery();
  const toggle = useToggleRuleAiSearchMutation({
    onError: (error, turnOn) =>
      addError(error, { title: turnOn ? i18n.ENABLE_ERROR : i18n.DISABLE_ERROR }),
  });
  const rebuild = useRunRuleAiSearchMutation({
    onError: (error) => addError(error, { title: i18n.REBUILD_ERROR }),
  });

  const enabled = status?.enabled === true;
  const gateOpen = status?.gate.open === true;
  const isBusy = isLoading || toggle.isLoading || rebuild.isLoading;
  const statusText = getStatusText(status);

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
      <EuiFormRow>
        <EuiSwitch
          label={i18n.SETTINGS_SWITCH_LABEL}
          checked={enabled}
          // Turning off stays possible when the gate closes, for example after a license change.
          disabled={isBusy || (!gateOpen && !enabled)}
          onChange={(event) => toggle.mutate(event.target.checked)}
          data-test-subj="ruleAiSearchSwitch"
        />
      </EuiFormRow>
      {statusText && (
        <EuiText size="s" data-test-subj="ruleAiSearchStatus">
          <p>{statusText}</p>
        </EuiText>
      )}
      {enabled && status && (
        <>
          <StatusDetails status={status} />
          <EuiSpacer size="s" />
          <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiButton
                size="s"
                onClick={() => rebuild.mutate({ rebuild: true })}
                isLoading={rebuild.isLoading}
                isDisabled={isBusy || !gateOpen}
                data-test-subj="ruleAiSearchRebuild"
              >
                {i18n.REBUILD_BUTTON}
              </EuiButton>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiLink
                href={application.getUrlForApp('workflows', {
                  path: `/${encodeURIComponent(status.workflowId)}`,
                })}
                target="_blank"
                data-test-subj="ruleAiSearchWorkflowLink"
              >
                {i18n.VIEW_WORKFLOW}
              </EuiLink>
            </EuiFlexItem>
          </EuiFlexGroup>
          <EuiSpacer size="xs" />
          <EuiText size="xs" color="subdued">
            <p>{i18n.REBUILD_HELP}</p>
          </EuiText>
        </>
      )}
      <EuiSpacer size="m" />
    </div>
  );
};
