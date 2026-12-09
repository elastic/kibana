/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiButtonEmpty, EuiPopover, EuiSelectable, type EuiSelectableOption } from '@elastic/eui';
import { isAccepted } from '@kbn/nightshift-investigations-plugin/common';
import { i18n } from '@kbn/i18n';
import React, { useMemo, useState } from 'react';
import { useOwnershipTeams } from '../../data/ownership/use_ownership_api';
import { StateMark } from '../../pages/ownership/state_badge';

const ACTIVE = i18n.translate('xpack.nightshift.setTeamButton.active', {
  defaultMessage: 'Active',
});

const SET_TEAM = i18n.translate('xpack.nightshift.setTeamButton.label', {
  defaultMessage: 'Set team',
});

interface SetTeamButtonProps {
  /** Called with the slug of the accepted team a person picked. */
  onSelect: (team: string) => void;
  testSubject: string;
}

/** Picks one accepted team, for the bulk action on the selected investigations. */
export const SetTeamButton = ({ onSelect, testSubject }: SetTeamButtonProps) => {
  const [isOpen, setIsOpen] = useState(false);
  const { data } = useOwnershipTeams();
  const options = useMemo<Array<EuiSelectableOption<{ value?: string }>>>(() => {
    const active = (data?.teams ?? [])
      .filter((team) => isAccepted(team.status))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((team) => ({
        key: team.slug,
        value: team.slug,
        label: team.name,
        prepend: <StateMark state="confirmed" testSubject={`${testSubject}Mark-${team.slug}`} />,
        'data-test-subj': `${testSubject}Option-${team.slug}`,
      }));
    // Only accepted teams can be set, so Active is the one section; Discovered ones are left out.
    return active.length === 0
      ? []
      : [{ key: 'group-active', label: ACTIVE, isGroupLabel: true }, ...active];
  }, [data?.teams, testSubject]);

  return (
    <EuiPopover
      aria-label={SET_TEAM}
      button={
        <EuiButtonEmpty
          size="s"
          iconType="users"
          data-test-subj={`${testSubject}Button`}
          onClick={() => setIsOpen((current) => !current)}
        >
          {SET_TEAM}
        </EuiButtonEmpty>
      }
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      panelPaddingSize="none"
    >
      <EuiSelectable<{ value?: string }>
        aria-label={SET_TEAM}
        singleSelection="always"
        searchable
        searchProps={{
          placeholder: i18n.translate('xpack.nightshift.setTeamButton.searchPlaceholder', {
            defaultMessage: 'Search teams',
          }),
          compressed: true,
        }}
        options={options}
        emptyMessage={i18n.translate('xpack.nightshift.setTeamButton.empty', {
          defaultMessage: 'No accepted teams yet',
        })}
        onChange={(next) => {
          const picked = next.find(({ checked }) => checked === 'on')?.value;
          if (picked) {
            setIsOpen(false);
            onSelect(picked);
          }
        }}
        height={options.length > 8 ? 320 : undefined}
        listProps={{ bordered: false }}
      >
        {(list, search) => (
          <div style={{ inlineSize: 280 }}>
            <div style={{ padding: 8 }}>{search}</div>
            {list}
          </div>
        )}
      </EuiSelectable>
    </EuiPopover>
  );
};
