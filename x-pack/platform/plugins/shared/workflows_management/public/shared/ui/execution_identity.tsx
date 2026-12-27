/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiDescriptionList } from '@elastic/eui';
import React from 'react';
import { i18n } from '@kbn/i18n';
import { useUiSetting } from '@kbn/kibana-react-plugin/public';
import {
  EXECUTION_RUN_AS_MODES,
  isScheduleStartedExecution,
  type WorkflowExecutionDto,
} from '@kbn/workflows';
import { WORKFLOWS_UI_SHOW_EXECUTOR_SETTING_ID } from '@kbn/workflows/common/constants';
import { ServiceAccountName } from '../../entities/service_accounts';
import { executedByFallbackLabel, getExecutedByLabel } from '../../entities/user_profiles';
import { useKibana } from '../../hooks/use_kibana';

type RunIdentity = NonNullable<WorkflowExecutionDto['effectiveIdentity']>;
type Starter = Pick<WorkflowExecutionDto, 'executedBy' | 'executedByProfile' | 'triggeredBy'>;

export const startedByLabel = i18n.translate('workflows.execution.startedBy', {
  defaultMessage: 'Started by',
});
export const ranAsLabel = i18n.translate('workflows.execution.ranAs', {
  defaultMessage: 'Ran as',
});
export const runAsModeLabel = i18n.translate('workflows.execution.runAsMode', {
  defaultMessage: 'Run as mode',
});
export const runAsModeNames = {
  owner: i18n.translate('workflows.execution.mode.owner', { defaultMessage: 'Owner' }),
  initiator: i18n.translate('workflows.execution.mode.initiator', { defaultMessage: 'Initiator' }),
  service_account: i18n.translate('workflows.execution.mode.serviceAccount', {
    defaultMessage: 'Service account',
  }),
};

export const runAsModeFilterOptions = [
  {
    value: '',
    text: i18n.translate('workflows.execution.identity.all', { defaultMessage: 'All' }),
  },
  ...EXECUTION_RUN_AS_MODES.map((mode) => ({
    value: mode,
    text: runAsModeNames[mode],
  })),
];

export const scheduleStarter = (starter: Starter): string | undefined =>
  isScheduleStartedExecution(starter)
    ? i18n.translate('workflows.execution.schedule', { defaultMessage: 'Schedule' })
    : undefined;

export const getRunAsTitle = (identity: RunIdentity): string => {
  if (identity.type === 'user') {
    return ranAsLabel;
  }
  return identity.inheritedFrom
    ? i18n.translate('workflows.execution.inheritedRunAsLabel', {
        defaultMessage: 'Run as (inherited from parent)',
      })
    : i18n.translate('workflows.execution.runAsLabel', { defaultMessage: 'Run as' });
};

export const getRunIdentityLabel = (identity: RunIdentity, showExecutor: boolean): string => {
  if (identity.type === 'service_account') {
    return identity.inheritedFrom
      ? i18n.translate('workflows.execution.inheritedAccount', {
          defaultMessage: '{id} (inherited)',
          values: { id: identity.id },
        })
      : identity.id;
  }
  return showExecutor
    ? i18n.translate('workflows.execution.userWithMode', {
        defaultMessage: '{username} ({mode})',
        values: { username: identity.username, mode: runAsModeNames[identity.mode] },
      })
    : runAsModeNames[identity.mode];
};

export const RunIdentityName = ({
  identity,
  showExecutor,
}: {
  identity: RunIdentity;
  showExecutor: boolean;
}) =>
  identity.type === 'service_account' ? (
    <ServiceAccountName id={identity.id} />
  ) : (
    <span title={showExecutor ? (identity.profileUid ?? identity.realm) : undefined}>
      {getRunIdentityLabel(identity, showExecutor)}
    </span>
  );

export const ExecutionIdentity = ({
  identity,
  ...starter
}: Starter & { identity: RunIdentity }) => {
  const showExecutor = useUiSetting<boolean>(WORKFLOWS_UI_SHOW_EXECUTOR_SETTING_ID, true);
  const { cloud } = useKibana().services;
  const resolvedExecutedBy = showExecutor
    ? getExecutedByLabel(
        starter.executedByProfile,
        executedByFallbackLabel(starter.executedBy, !cloud?.isServerlessEnabled)
      )
    : undefined;
  return (
    <EuiDescriptionList
      data-test-subj="workflowExecutionIdentity"
      listItems={[
        {
          title: startedByLabel,
          description: scheduleStarter(starter) || resolvedExecutedBy || '-',
        },
        {
          title: getRunAsTitle(identity),
          description: <RunIdentityName identity={identity} showExecutor={showExecutor} />,
        },
      ]}
    />
  );
};
