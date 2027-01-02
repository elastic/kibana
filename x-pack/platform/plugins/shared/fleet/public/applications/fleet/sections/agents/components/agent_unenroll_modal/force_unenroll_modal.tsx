/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { i18n } from '@kbn/i18n';
import { EuiCheckbox, EuiConfirmModal, EuiLink, EuiSpacer, useGeneratedHtmlId } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import { KbnWarningCallout } from '@kbn/ui-callout';

import type { Agent } from '../../../../types';
import { isAgentUninstallCapable } from '../../../../../../../common/services';
import { useStartServices } from '../../../../hooks';

import { useUnenrollAgents } from './use_unenroll_agents';

interface Props {
  onClose: () => void;
  agents: Agent[] | string;
  agentCount: number;
  hasFleetServer?: boolean;
}

export const AgentForceUnenrollModal: React.FunctionComponent<Props> = ({
  onClose,
  agents,
  agentCount,
  hasFleetServer = false,
}) => {
  const confirmModalTitleId = useGeneratedHtmlId();
  const ignoreScheduledUninstallId = useGeneratedHtmlId();
  const { docLinks } = useStartServices();
  const [ignoreScheduledUninstall, setIgnoreScheduledUninstall] = useState(false);

  const { isSubmitting, isSingleAgent, onSubmit } = useUnenrollAgents({
    agents,
    agentCount,
    revoke: true,
    ignoreScheduledUninstall,
    onClose,
  });

  // A selection by query has no agents to inspect, so it may include some.
  const mayHaveScheduledUninstall =
    typeof agents === 'string' || agents.some((agent) => isAgentUninstallCapable(agent));

  const learnMore = (
    <EuiLink href={docLinks.links.fleet.unenrollElasticAgent} target="_blank" external>
      <FormattedMessage
        id="xpack.fleet.forceUnenrollAgents.learnMoreLink"
        defaultMessage="Learn more"
      />
    </EuiLink>
  );

  return (
    <EuiConfirmModal
      data-test-subj="agentForceUnenrollModal"
      aria-labelledby={confirmModalTitleId}
      title={
        isSingleAgent ? (
          <FormattedMessage
            id="xpack.fleet.forceUnenrollAgents.deleteSingleTitle"
            defaultMessage="Force unenroll agent"
          />
        ) : (
          <FormattedMessage
            id="xpack.fleet.forceUnenrollAgents.deleteMultipleTitle"
            defaultMessage="Force unenroll {count} agents"
            values={{ count: agentCount }}
          />
        )
      }
      titleProps={{ id: confirmModalTitleId }}
      onCancel={onClose}
      onConfirm={onSubmit}
      cancelButtonText={
        <FormattedMessage
          id="xpack.fleet.forceUnenrollAgents.cancelButtonLabel"
          defaultMessage="Cancel"
        />
      }
      confirmButtonDisabled={isSubmitting}
      confirmButtonText={
        isSingleAgent ? (
          <FormattedMessage
            id="xpack.fleet.forceUnenrollAgents.confirmSingleButtonLabel"
            defaultMessage="Force unenroll agent"
          />
        ) : (
          <FormattedMessage
            id="xpack.fleet.forceUnenrollAgents.confirmMultipleButtonLabel"
            defaultMessage="Force unenroll {count} agents"
            values={{ count: agentCount }}
          />
        )
      }
      buttonColor="danger"
    >
      {hasFleetServer ? (
        <>
          <KbnWarningCallout
            announceOnMount
            title={
              isSingleAgent
                ? i18n.translate('xpack.fleet.forceUnenrollAgents.fleetServerTitle', {
                    defaultMessage: 'This agent is running Fleet Server',
                  })
                : i18n.translate('xpack.fleet.forceUnenrollAgents.fleetServerMultipleTitle', {
                    defaultMessage: 'Some of these agents are running Fleet Server',
                  })
            }
            text={
              isSingleAgent ? (
                <FormattedMessage
                  id="xpack.fleet.forceUnenrollAgents.fleetServerDescription"
                  defaultMessage="Force unenrolling this agent will disconnect a Fleet Server and prevent agents from sending data if no other Fleet Servers exist."
                />
              ) : (
                <FormattedMessage
                  id="xpack.fleet.forceUnenrollAgents.fleetServerMultipleDescription"
                  defaultMessage="Force unenrolling these agents will disconnect the Fleet Servers they run and prevent agents from sending data if no other Fleet Servers exist."
                />
              )
            }
          />
          <EuiSpacer />
        </>
      ) : null}
      <KbnWarningCallout
        title={
          isSingleAgent
            ? i18n.translate('xpack.fleet.forceUnenrollAgents.notNotifiedSingleTitle', {
                defaultMessage: 'This action does not notify the agent of unenrollment',
              })
            : i18n.translate('xpack.fleet.forceUnenrollAgents.notNotifiedMultipleTitle', {
                defaultMessage: 'This action does not notify the agents of unenrollment',
              })
        }
        text={
          isSingleAgent ? (
            <FormattedMessage
              id="xpack.fleet.forceUnenrollAgents.whenToUseSingleDescription"
              defaultMessage="Use this if the agent is stuck offline or in a compromised state. Otherwise, unenroll or uninstall the agent."
            />
          ) : (
            <FormattedMessage
              id="xpack.fleet.forceUnenrollAgents.whenToUseMultipleDescription"
              defaultMessage="Use this if the agents are stuck offline or in a compromised state. Otherwise, unenroll or uninstall the agents."
            />
          )
        }
      />
      <EuiSpacer />
      <p>
        <FormattedMessage
          id="xpack.fleet.forceUnenrollAgents.consequencesDescription"
          defaultMessage="This action revokes {count, plural, one {the agent's} other {the agents''}} local API keys and marks {count, plural, one {it} other {them}} Unenrolled in Fleet.
            {count, plural, one {The agent} other {The agents}} will keep running on {count, plural, one {the host} other {their hosts}} and can keep trying to send data using the revoked output keys until {count, plural, one {it is} other {they are}} uninstalled from {count, plural, one {the host} other {their hosts}}. {count, plural, one {It} other {They}} cannot be
            uninstalled remotely afterwards, and Fleet will not register a later manual uninstall. {learnMore}"
          values={{ count: agentCount, learnMore }}
        />
      </p>
      {mayHaveScheduledUninstall ? (
        <>
          <EuiSpacer />
          <EuiCheckbox
            id={ignoreScheduledUninstallId}
            data-test-subj="forceUnenrollIgnoreScheduledUninstallCheckbox"
            checked={ignoreScheduledUninstall}
            onChange={(e) => setIgnoreScheduledUninstall(e.target.checked)}
            label={i18n.translate('xpack.fleet.forceUnenrollAgents.ignoreScheduledUninstallLabel', {
              defaultMessage:
                'Also force unenroll {count, plural, one {the agent} other {agents}} with a scheduled uninstall',
              values: { count: agentCount },
            })}
          />
          <EuiSpacer size="xs" />
          <p>
            <FormattedMessage
              id="xpack.fleet.forceUnenrollAgents.ignoreScheduledUninstallDescription"
              defaultMessage="Fleet refuses to force unenroll {count, plural, one {an agent} other {agents}} while an uninstall may still run, because {count, plural, one {it} other {they}} can no longer receive a cancel once the keys are revoked. If {count, plural, one {it} other {they}} already received the uninstall, {count, plural, one {it} other {they}} will still uninstall at the scheduled time."
              values={{ count: agentCount }}
            />
          </p>
        </>
      ) : null}
    </EuiConfirmModal>
  );
};
