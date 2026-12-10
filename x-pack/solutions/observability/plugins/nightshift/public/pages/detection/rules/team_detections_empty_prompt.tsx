/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiButton, EuiEmptyPrompt, EuiFlexGroup, EuiFlexItem } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React from 'react';
import { useOwnershipTeams } from '../../../data/ownership/use_ownership_api';
import { useCopyInstructions } from '../../../chat/use_copy_instructions';
import { AgentActionMenu } from '../../../components/ui/agent_action_menu';
import { useAskNightshiftMessage } from '../../knowledge/wiki/use_ask_nightshift';

const labels = {
  title: i18n.translate('xpack.nightshift.detectionPage.rules.teamEmpty.title', {
    defaultMessage: "You don't appear to have any detections set up",
  }),
  add: i18n.translate('xpack.nightshift.detectionPage.rules.teamEmpty.add', {
    defaultMessage: 'Click to add some',
  }),
  helpSetUp: i18n.translate('xpack.nightshift.detectionPage.rules.teamEmpty.helpSetUp', {
    defaultMessage: 'Help me set some up',
  }),
};

/** A short ask: the `nightshift-team-detections` skill knows the steps. */
export const buildSetUpDetectionsPrompt = (teamName?: string): string =>
  teamName
    ? i18n.translate('xpack.nightshift.detectionPage.rules.teamEmpty.askAgentTeam', {
        defaultMessage: 'Help me set up detections for the {name} team',
        values: { name: teamName },
      })
    : i18n.translate('xpack.nightshift.detectionPage.rules.teamEmpty.askAgent', {
        defaultMessage: 'Help me set up detections for my team',
      });

/**
 * Shown on the Rules tab when it is filtered to a team that has no detections: add some the usual
 * way, or ask the agent to help.
 */
export const TeamDetectionsEmptyPrompt = ({
  teamSlug,
  onAdd,
}: {
  teamSlug: string;
  /** Opens the existing way to add a detection. */
  onAdd: () => void;
}) => {
  const { data } = useOwnershipTeams();
  const ask = useAskNightshiftMessage();
  const copy = useCopyInstructions();
  const name = data?.teams.find(({ slug }) => slug === teamSlug)?.name ?? teamSlug;
  return (
    <EuiEmptyPrompt
      iconType="magnify"
      titleSize="xs"
      paddingSize="m"
      title={<h3>{labels.title}</h3>}
      actions={
        <EuiFlexGroup gutterSize="s" justifyContent="center" responsive={false} wrap>
          <EuiFlexItem grow={false}>
            <EuiButton
              size="s"
              iconType="plusCircle"
              onClick={onAdd}
              data-test-subj="nightshiftDetectionTeamEmptyAdd"
            >
              {labels.add}
            </EuiButton>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <AgentActionMenu
              onTalk={ask ? () => ask(buildSetUpDetectionsPrompt(name)) : undefined}
              onCopy={() => copy(buildSetUpDetectionsPrompt(name), 'detections')}
              button={(toggle) => (
                <EuiButton
                  fill
                  size="s"
                  iconType="sparkles"
                  onClick={toggle}
                  data-test-subj="nightshiftDetectionTeamEmptyHelp"
                >
                  {labels.helpSetUp}
                </EuiButton>
              )}
            />
          </EuiFlexItem>
        </EuiFlexGroup>
      }
      data-test-subj="nightshiftDetectionTeamEmpty"
    />
  );
};
