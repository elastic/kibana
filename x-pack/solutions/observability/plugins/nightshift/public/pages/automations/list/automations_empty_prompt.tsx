/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getEbtProps } from '@kbn/ebt-click';
import React, { useState } from 'react';
import {
  EuiButton,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPopover,
  EuiPopoverFooter,
  EuiSelectable,
  EuiToolTip,
  useEuiTheme,
  type EuiSelectableOption,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useUpdateAutomation, type Automation } from '../../../data/automations/use_automations';
import { useOwnershipTeams } from '../../../data/ownership/use_ownership_api';
import { useAskNightshiftMessage } from '../../knowledge/wiki/use_ask_nightshift';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';
import { buildSuggestAutomationsPrompt } from '../utils/suggest_automations_prompt';
import { listLabels } from './translations';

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
  addExisting: i18n.translate('xpack.nightshift.automations.teamEmpty.addExisting', {
    defaultMessage: 'Add existing automations',
  }),
  helpSetUp: i18n.translate('xpack.nightshift.automations.teamEmpty.helpSetUp', {
    defaultMessage: 'Help me set up automations for this team',
  }),
  search: i18n.translate('xpack.nightshift.automations.teamEmpty.search', {
    defaultMessage: 'Find automation...',
  }),
  nothingToAdd: i18n.translate('xpack.nightshift.automations.teamEmpty.nothingToAdd', {
    defaultMessage: 'Every automation already has a team',
  }),
  save: i18n.translate('xpack.nightshift.automations.teamEmpty.save', {
    defaultMessage: 'Save',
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
  const { euiTheme } = useEuiTheme();
  const { data } = useOwnershipTeams();
  const ask = useAskNightshiftMessage();
  const updateAutomation = useUpdateAutomation();
  const [isOpen, setIsOpen] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const name = data?.teams.find(({ slug }) => slug === teamSlug)?.name ?? teamSlug;
  const options: Array<EuiSelectableOption<{ value?: string }>> = unassigned.map((automation) => ({
    key: automation.id,
    label: automation.name,
    checked: picked.includes(automation.id) ? 'on' : undefined,
    'data-test-subj': `automationTeamPick-${automation.id}`,
  }));
  const close = () => {
    setIsOpen(false);
    setPicked([]);
  };
  const save = async () => {
    const chosen = unassigned.filter(({ id }) => picked.includes(id));
    try {
      await Promise.all(
        chosen.map((automation) =>
          updateAutomation.mutateAsync({
            id: automation.id,
            body: { name: automation.name, teams: [...(automation.teams ?? []), teamSlug] },
          })
        )
      );
      close();
    } catch {
      // The failed update already toasted; the picker stays open to try again.
    }
  };
  const addButton = (
    <EuiButton
      size="s"
      iconType="plusCircle"
      isDisabled={!canManage}
      onClick={() => setIsOpen((open) => !open)}
      data-test-subj="automationsTeamEmptyAddExisting"
    >
      {teamEmptyLabels.addExisting}
    </EuiButton>
  );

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
            {disabledReason || !canManage ? (
              <EuiToolTip content={disabledReason}>{addButton}</EuiToolTip>
            ) : (
              <EuiPopover
                aria-label={teamEmptyLabels.addExisting}
                button={addButton}
                isOpen={isOpen}
                closePopover={close}
                panelPaddingSize="none"
              >
                <EuiSelectable<{ value?: string }>
                  aria-label={teamEmptyLabels.addExisting}
                  searchable
                  searchProps={{ placeholder: teamEmptyLabels.search, compressed: true }}
                  options={options}
                  emptyMessage={teamEmptyLabels.nothingToAdd}
                  onChange={(next) =>
                    setPicked(
                      next.filter(({ checked }) => checked === 'on').map(({ key }) => key ?? '')
                    )
                  }
                  listProps={{ bordered: false }}
                  height={options.length > 8 ? 320 : undefined}
                >
                  {(list, search) => (
                    <div css={{ width: 320 }}>
                      <div css={{ padding: euiTheme.size.s }}>{search}</div>
                      {list}
                      <EuiPopoverFooter paddingSize="s">
                        <EuiButton
                          size="s"
                          fill
                          fullWidth
                          isDisabled={picked.length === 0}
                          isLoading={updateAutomation.isLoading}
                          onClick={save}
                          data-test-subj="automationsTeamEmptySave"
                        >
                          {teamEmptyLabels.save}
                        </EuiButton>
                      </EuiPopoverFooter>
                    </div>
                  )}
                </EuiSelectable>
              </EuiPopover>
            )}
          </EuiFlexItem>
          {ask && (
            <EuiFlexItem grow={false}>
              <EuiButton
                fill
                size="s"
                iconType="sparkles"
                onClick={() =>
                  ask(buildSuggestAutomationsPrompt({ teams: [{ name, slug: teamSlug }] }))
                }
                data-test-subj="automationsTeamEmptyHelp"
              >
                {teamEmptyLabels.helpSetUp}
              </EuiButton>
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
      }
      data-test-subj="automationsTeamEmptyState"
    />
  );
};
