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
import { useMutation, useQueryClient } from '@kbn/react-query';
import { RULE_AI_SEARCH_STALE_SYNC_MS } from '../../../../../common/detection_engine/rule_management/ai_search';
import {
  RULE_AI_SEARCH_DISABLE_URL,
  RULE_AI_SEARCH_ENABLE_URL,
  RULE_AI_SEARCH_RUN_URL,
} from '../../../../../common/api/detection_engine/rule_management';
import type {
  GetRuleAiSearchStatusResponse,
  RunRuleAiSearchRequestBodyInput,
} from '../../../../../common/api/detection_engine/rule_management';
import { FormattedRelativePreferenceDate } from '../../../../common/components/formatted_date';
import { useAppToasts } from '../../../../common/hooks/use_app_toasts';
import { useKibana } from '../../../../common/lib/kibana';
import * as i18n from '../../../rule_management_ui/components/rules_table/ai_search/translations';
import {
  RULE_AI_SEARCH_STATUS_QUERY_KEY,
  useRuleAiSearchStatus,
} from '../../../rule_management_ui/components/rules_table/ai_search/use_rule_ai_search_status';

/** One line about the state of AI search in the space. */
const getStatusText = (status: GetRuleAiSearchStatusResponse | undefined): string | undefined => {
  if (!status) {
    return undefined;
  }
  if (!status.gate.open) {
    return i18n.GATE_REASON(status.gate.reason);
  }
  if (!status.enabled) {
    return i18n.STATUS_OFF;
  }
  if (status.firstSyncComplete) {
    return i18n.STATUS_READY;
  }
  return status.progress
    ? i18n.STATUS_FIRST_SYNC(status.progress.indexed, status.progress.total)
    : i18n.STATUS_FIRST_SYNC_STARTING;
};

/** The progress of the first sync, and the time of the last sync that compared every rule. */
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
    services: { http, application },
  } = useKibana();
  const { addError } = useAppToasts();
  const queryClient = useQueryClient();
  const { data: status, isLoading } = useRuleAiSearchStatus();
  const refreshStatus = () => queryClient.invalidateQueries([RULE_AI_SEARCH_STATUS_QUERY_KEY]);

  const toggle = useMutation(
    async (turnOn: boolean) => {
      await http.post(turnOn ? RULE_AI_SEARCH_ENABLE_URL : RULE_AI_SEARCH_DISABLE_URL, {
        version: '1',
      });
    },
    {
      onError: (error: Error, turnOn) =>
        addError(error, { title: turnOn ? i18n.ENABLE_ERROR : i18n.DISABLE_ERROR }),
      onSettled: refreshStatus,
    }
  );

  const rebuild = useMutation(
    async () => {
      const body: RunRuleAiSearchRequestBodyInput = { rebuild: true };
      await http.post(RULE_AI_SEARCH_RUN_URL, { version: '1', body: JSON.stringify(body) });
    },
    {
      onError: (error: Error) => addError(error, { title: i18n.REBUILD_ERROR }),
      onSettled: refreshStatus,
    }
  );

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
                onClick={() => rebuild.mutate()}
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
