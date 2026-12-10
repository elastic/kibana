/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiPopover,
  EuiPopoverFooter,
  EuiSelectable,
  EuiToolTip,
  useEuiTheme,
  type EuiSelectableOption,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useUpdateAutomation, type Automation } from '../../../data/automations/use_automations';

const labels = {
  addExisting: i18n.translate('xpack.nightshift.automations.teamEmpty.addExisting', {
    defaultMessage: 'Add existing automations',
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
 * Quiet control to assign unassigned automations to a team. Used on the Automations empty
 * state and the team flyout Automations section.
 */
export const AddExistingAutomations = ({
  teamSlug,
  unassigned,
  canManage,
  disabledReason,
  testSubject = 'automationsTeamEmptyAddExisting',
  saveTestSubject = 'automationsTeamEmptySave',
  variant = 'subtle',
}: {
  teamSlug: string;
  unassigned: Automation[];
  canManage: boolean;
  disabledReason?: string;
  testSubject?: string;
  saveTestSubject?: string;
  /** `filled` is the one blue button of an empty state; `subtle` sits beside one. */
  variant?: 'filled' | 'subtle';
}) => {
  const { euiTheme } = useEuiTheme();
  const updateAutomation = useUpdateAutomation();
  const [isOpen, setIsOpen] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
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
  const addProps = {
    size: 's' as const,
    iconType: 'plusCircle',
    isDisabled: !canManage,
    onClick: () => setIsOpen((open) => !open),
    'data-test-subj': testSubject,
  };
  const addButton =
    variant === 'filled' ? (
      <EuiButton fill {...addProps}>
        {labels.addExisting}
      </EuiButton>
    ) : (
      <EuiButtonEmpty {...addProps}>{labels.addExisting}</EuiButtonEmpty>
    );

  if (disabledReason || !canManage) {
    return <EuiToolTip content={disabledReason}>{addButton}</EuiToolTip>;
  }

  return (
    <EuiPopover
      aria-label={labels.addExisting}
      button={addButton}
      isOpen={isOpen}
      closePopover={close}
      panelPaddingSize="none"
    >
      <EuiSelectable<{ value?: string }>
        aria-label={labels.addExisting}
        searchable
        searchProps={{ placeholder: labels.search, compressed: true }}
        options={options}
        emptyMessage={labels.nothingToAdd}
        onChange={(next) =>
          setPicked(next.filter(({ checked }) => checked === 'on').map(({ key }) => key ?? ''))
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
                data-test-subj={saveTestSubject}
              >
                {labels.save}
              </EuiButton>
            </EuiPopoverFooter>
          </div>
        )}
      </EuiSelectable>
    </EuiPopover>
  );
};
