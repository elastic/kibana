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
  EuiLoadingSpinner,
  EuiTextColor,
} from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import { i18n } from '@kbn/i18n';
import { KbnSuccessCallout, KbnWarningCallout } from '@kbn/ui-callout';

import type { VerifyCloudConnectorIacKeyResponse } from '../../../../common/types/rest_spec/cloud_connector';
import { CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS } from '../../../../common/services/cloud_connectors/test_subjects';

export interface IacKeyCheckCalloutProps {
  result: VerifyCloudConnectorIacKeyResponse;
  /** How many integrations the check covers; pluralises the copy. */
  integrationCount?: number;
  /** Required unless `isNewIdentity`. */
  onUpdateStack?: () => void;
  isUpdating?: boolean;
  /**
   * The user has launched the stack update for this verdict (`key_mismatch` or `no_key`, both
   * blocking). The callout switches to a "launched" state that tells them to finish in the AWS
   * console and continue; Update stays available to relaunch.
   */
  updateLaunched?: boolean;
  /**
   * Shown on New Identity for a launch whose inputs changed before it made an identity: there
   * is no identity or stack to update yet, so the action is Launch (below the callout).
   */
  isNewIdentity?: boolean;
  /**
   * The host saves this selection whatever the check says (an edit that keeps its identity and
   * inputs), so the callout says an update is available and that Save works, instead of required.
   */
  isUpdateOptional?: boolean;
  /** The launched stack can report its update back, and has not yet. */
  isWaitingForReport?: boolean;
  /** Offered while waiting for the report: give the wait up, keeping the launch. */
  onStopWaiting?: () => void;
  isStoppingWait?: boolean;
  /**
   * The wait for the report ended without one, but a report is still recorded on the identity
   * whenever the stack sends it; nothing here will show it.
   */
  isReportUnwatched?: boolean;
}

/** Shown in place of the check's callout once the updated stack has reported and the template now covers the selection. */
export const IacKeyCheckUpdatedCallout: React.FC<{ integrationCount?: number }> = ({
  integrationCount = 1,
}) => (
  <KbnSuccessCallout
    title={
      <FormattedMessage
        id="xpack.fleet.cloudConnector.iacCheck.updatedTitle"
        defaultMessage="CloudFormation stack updated"
      />
    }
    size="m"
    announceOnMount
    data-test-subj={CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.UPDATED_CALLOUT}
    text={
      <p>
        <FormattedMessage
          id="xpack.fleet.cloudConnector.iacCheck.updatedBody"
          defaultMessage="This identity's IAM role now grants what {count, plural, one {this integration} other {these integrations}} needs."
          values={{ count: integrationCount }}
        />
      </p>
    }
  />
);

/** Renders null when the IAC key matches or there is no actionable reason. */
export const IacKeyCheckCallout: React.FC<IacKeyCheckCalloutProps> = ({
  result,
  integrationCount = 1,
  onUpdateStack,
  isUpdating = false,
  updateLaunched = false,
  isNewIdentity = false,
  isUpdateOptional = false,
  isWaitingForReport = false,
  onStopWaiting,
  isStoppingWait = false,
  isReportUnwatched = false,
}) => {
  if (result.matches || !result.reason) {
    return null;
  }

  // One message whether the stored key is missing (no_key) or mismatched: both mean the deployed
  // template does not cover the selection, and users are never told an identity "uses the static
  // template".
  const title = updateLaunched ? (
    <FormattedMessage
      id="xpack.fleet.cloudConnector.iacCheck.launchedTitle"
      defaultMessage="CloudFormation stack update opened"
    />
  ) : isUpdateOptional ? (
    <FormattedMessage
      id="xpack.fleet.cloudConnector.iacCheck.optionalTitle"
      defaultMessage="CloudFormation stack update available"
    />
  ) : (
    <FormattedMessage
      id="xpack.fleet.cloudConnector.iacCheck.mismatchTitle"
      defaultMessage="CloudFormation stack update required"
    />
  );

  // The onboarding checks a whole package set, so there is no single title to name; the copy uses
  // a count-aware placeholder instead.
  const integration = (
    <strong>
      {i18n.translate('xpack.fleet.cloudConnector.iacCheck.integrationFallback', {
        defaultMessage: '{count, plural, one {this integration} other {these integrations}}',
        values: { count: integrationCount },
      })}
    </strong>
  );

  const bodyText = updateLaunched ? (
    <FormattedMessage
      id="xpack.fleet.cloudConnector.iacCheck.launchedBody"
      defaultMessage="Apply the update in the AWS console, then continue. The new services report once the stack is updated."
    />
  ) : isUpdateOptional ? (
    <FormattedMessage
      id="xpack.fleet.cloudConnector.iacCheck.optionalBody"
      defaultMessage="This identity's CloudFormation stack may not grant the permissions {integration} needs now. You can save. Collection for the affected inputs can fail until the stack is updated."
      values={{ integration }}
    />
  ) : (
    <FormattedMessage
      id="xpack.fleet.cloudConnector.iacCheck.mismatchBody"
      defaultMessage="The permissions {integration} needs have changed. Update the CloudFormation stack so this identity's IAM role grants only what the enabled inputs need, then complete setup."
      values={{ integration }}
    />
  );

  // Without the identity's stack ARN there is no stack to update: the only link Kibana could
  // build is quick-create, which makes a new stack and a new role the identity does not use. The
  // flyout on the identity's details captures the ARN (or launches a stack and records it), so
  // send the user there instead of offering an Update that cannot apply.
  const canUpdate = !isNewIdentity && Boolean(result.deploymentId);
  // No handler while the verdict shown is a placeholder for a check still on its way.
  const showUpdateAction = canUpdate && onUpdateStack !== undefined;

  const text = (
    <>
      <p>{bodyText}</p>
      {isWaitingForReport && (
        <EuiFlexGroup
          alignItems="center"
          gutterSize="s"
          responsive={false}
          data-test-subj={CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.WAITING_FOR_REPORT}
        >
          <EuiFlexItem grow={false}>
            <EuiLoadingSpinner size="m" />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <FormattedMessage
              id="xpack.fleet.cloudConnector.iacCheck.waitingForReport"
              defaultMessage="Waiting for CloudFormation to report the updated stack"
            />
          </EuiFlexItem>
          {onStopWaiting && (
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                size="xs"
                flush="both"
                onClick={onStopWaiting}
                isLoading={isStoppingWait}
                data-test-subj={CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.STOP_WAITING_BUTTON}
              >
                <FormattedMessage
                  id="xpack.fleet.cloudConnector.iacCheck.stopWaitingButton"
                  defaultMessage="Stop waiting"
                />
              </EuiButtonEmpty>
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
      )}
      {isReportUnwatched && (
        <p data-test-subj={CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.REPORT_UNWATCHED}>
          <EuiTextColor color="subdued">
            <FormattedMessage
              id="xpack.fleet.cloudConnector.iacCheck.reportUnwatched"
              defaultMessage="No longer waiting for CloudFormation to report. An update applied later is still recorded on this identity when the stack reports it."
            />
          </EuiTextColor>
        </p>
      )}
      {!canUpdate && !isNewIdentity && (
        <p>
          <EuiTextColor color="subdued">
            {isUpdateOptional ? (
              <FormattedMessage
                id="xpack.fleet.cloudConnector.iacCheck.noDeploymentIdOptional"
                defaultMessage="The stack ARN for this identity isn't recorded, so Kibana cannot open its stack update. Add the stack ARN from the identity's details in Fleet."
              />
            ) : (
              <FormattedMessage
                id="xpack.fleet.cloudConnector.iacCheck.noDeploymentId"
                defaultMessage="The stack ARN for this identity isn't recorded, so Kibana cannot open its stack update. Add the stack ARN from the identity's details in Fleet, then come back to complete setup."
              />
            )}
          </EuiTextColor>
        </p>
      )}
    </>
  );

  return (
    <KbnWarningCallout
      title={title}
      // Medium, not small: EUI renders a small callout's `text` inline (title · text), which
      // would run these paragraphs together on one line.
      size="m"
      announceOnMount
      data-test-subj={CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.CALLOUT}
      text={text}
      {...(showUpdateAction
        ? {
            actionProps: {
              primary: {
                iconType: 'rocket',
                isLoading: isUpdating,
                onClick: onUpdateStack,
                'data-test-subj': CLOUD_CONNECTOR_IAC_CHECK_TEST_SUBJECTS.UPDATE_STACK_BUTTON,
                children: (
                  <FormattedMessage
                    id="xpack.fleet.cloudConnector.iacCheck.updateStackButton"
                    defaultMessage="Update CloudFormation stack"
                  />
                ),
              },
            },
          }
        : {})}
    />
  );
};
