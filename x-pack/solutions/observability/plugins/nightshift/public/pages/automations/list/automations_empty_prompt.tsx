/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getEbtProps } from '@kbn/ebt-click';
import React from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiToolTip,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { Automation } from '../../../data/automations/use_automations';
import { useOwnershipServices, useOwnershipTeams } from '../../../data/ownership/use_ownership_api';
import { useCopyInstructions } from '../../../chat/use_copy_instructions';
import { AgentActionMenu } from '../../../components/ui/agent_action_menu';
import { useAskNightshiftMessage } from '../../knowledge/wiki/use_ask_nightshift';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';
import { buildSuggestAutomationsPrompt } from '../utils/suggest_automations_prompt';
import { listLabels } from './translations';
import { AddExistingAutomations } from './add_existing_automations';

export const AutomationsEmptyPrompt = ({
  onCreate,
  createDisabledReason,
}: {
  onCreate?: () => void;
  /** Shows the create action disabled, with this reason, instead of hiding it. */
  createDisabledReason?: string;
}) => (
  <EuiEmptyPrompt
    titleSize="xs"
    paddingSize="m"
    title={<h3>{listLabels.emptyTitle}</h3>}
    body={<p>{listLabels.emptyBody}</p>}
    actions={
      createDisabledReason ? (
        <EuiToolTip content={createDisabledReason}>
          <EuiButton data-test-subj="automationsCreateCustom" size="s" isDisabled>
            {listLabels.createCustom}
          </EuiButton>
        </EuiToolTip>
      ) : onCreate ? (
        <EuiButton
          data-test-subj="automationsCreateCustom"
          size="s"
          onClick={onCreate}
          {...getEbtProps({
            action: NIGHTSHIFT_EBT_ACTIONS.CREATE_AUTOMATION,
            element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_LIST,
          })}
        >
          {listLabels.createCustom}
        </EuiButton>
      ) : undefined
    }
    data-test-subj="automationsEmptyState"
  />
);

export const FilteredEmptyPrompt = ({ onClearFilters }: { onClearFilters: () => void }) => (
  <EuiEmptyPrompt
    title={<h2>{listLabels.filteredEmptyTitle}</h2>}
    body={<p>{listLabels.filteredEmptyBody}</p>}
    actions={
      <EuiButton
        data-test-subj="nightshiftAutomationsPageButton"
        onClick={onClearFilters}
        {...getEbtProps({
          action: NIGHTSHIFT_EBT_ACTIONS.CLEAR_AUTOMATION_FILTERS,
          element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_LIST,
        })}
      >
        {listLabels.clearSearchAndFilters}
      </EuiButton>
    }
  />
);

const teamEmptyLabels = {
  title: (name: string) =>
    i18n.translate('xpack.nightshift.automations.teamEmpty.title', {
      defaultMessage: '{name} has no automations yet',
      values: { name },
    }),
  body: i18n.translate('xpack.nightshift.automations.teamEmpty.body', {
    defaultMessage:
      'Add automations that already cover this team, or let Nightshift help set some up for them.',
  }),
  helpSetUp: i18n.translate('xpack.nightshift.automations.teamEmpty.helpSetUp', {
    defaultMessage: 'Create automations',
  }),
};

/**
 * Shown when the list is filtered to one team and it has no automations: add existing automations
 * nobody has given a team yet, or ask the agent to help set some up.
 */
export const TeamEmptyPrompt = ({
  teamSlug,
  unassigned,
  canManage,
  disabledReason,
}: {
  teamSlug: string;
  /** Automations without a team, the ones that can be added. */
  unassigned: Automation[];
  canManage: boolean;
  /** Why adding is disabled, shown on hover. */
  disabledReason?: string;
}) => {
  const { data } = useOwnershipTeams();
  const ask = useAskNightshiftMessage();
  const copy = useCopyInstructions();
  const name = data?.teams.find(({ slug }) => slug === teamSlug)?.name ?? teamSlug;
  const prompt = buildSuggestAutomationsPrompt({ teams: [{ name, slug: teamSlug }] });

  return (
    <EuiEmptyPrompt
      iconType="sparkles"
      titleSize="xs"
      paddingSize="m"
      title={<h3>{teamEmptyLabels.title(name)}</h3>}
      body={<p>{teamEmptyLabels.body}</p>}
      actions={
        <EuiFlexGroup gutterSize="s" justifyContent="center" responsive={false} wrap>
          <EuiFlexItem grow={false}>
            <AddExistingAutomations
              teamSlug={teamSlug}
              unassigned={unassigned}
              canManage={canManage}
              disabledReason={disabledReason}
              variant="filled"
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <AgentActionMenu
              onTalk={ask ? () => ask(prompt) : undefined}
              onCopy={() => copy(prompt, 'automations')}
              button={(toggle) => (
                <EuiButtonEmpty
                  size="s"
                  iconType="sparkles"
                  onClick={toggle}
                  data-test-subj="automationsTeamEmptyHelp"
                >
                  {teamEmptyLabels.helpSetUp}
                </EuiButtonEmpty>
              )}
            />
          </EuiFlexItem>
        </EuiFlexGroup>
      }
      data-test-subj="automationsTeamEmptyState"
    />
  );
};

const serviceEmptyLabels = {
  title: (name: string) =>
    i18n.translate('xpack.nightshift.automations.serviceEmpty.title', {
      defaultMessage: '{name} has no automations yet',
      values: { name },
    }),
  body: i18n.translate('xpack.nightshift.automations.serviceEmpty.body', {
    defaultMessage:
      'Let Nightshift help set up automations for this service. It drafts the request; you send it.',
  }),
};

/** Shown when the list is filtered to one service and nothing matches: ask the agent to help. */
export const ServiceEmptyPrompt = ({ service }: { service: string }) => {
  const { data } = useOwnershipServices();
  const ask = useAskNightshiftMessage();
  const copy = useCopyInstructions();
  const owner = data?.services.find(({ name }) => name === service)?.owner;
  const prompt = buildSuggestAutomationsPrompt({
    services: [service],
    teams: owner ? [{ name: owner.name, slug: owner.team }] : [],
  });
  return (
    <EuiEmptyPrompt
      iconType="sparkles"
      titleSize="xs"
      paddingSize="m"
      title={<h3>{serviceEmptyLabels.title(service)}</h3>}
      body={<p>{serviceEmptyLabels.body}</p>}
      actions={
        <AgentActionMenu
          onTalk={ask ? () => ask(prompt) : undefined}
          onCopy={() => copy(prompt, 'automations')}
          button={(toggle) => (
            <EuiButtonEmpty
              size="s"
              iconType="sparkles"
              onClick={toggle}
              data-test-subj="automationsServiceEmptyHelp"
            >
              {teamEmptyLabels.helpSetUp}
            </EuiButtonEmpty>
          )}
        />
      }
      data-test-subj="automationsServiceEmptyState"
    />
  );
};
