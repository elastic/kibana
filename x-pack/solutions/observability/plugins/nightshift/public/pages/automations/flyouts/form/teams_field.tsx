/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { EuiComboBox, EuiFlexGroup, EuiFlexItem } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useOwnershipTeams } from '../../../../data/ownership/use_ownership_api';
import { teamGroups, type TeamOption } from '../../../ownership/team_combo_box';
import { closeComboList, OptionActions } from '../../../ownership/option_actions';
import { StateMark } from '../../../ownership/state_badge';

export const teamLabels = {
  team: i18n.translate('xpack.nightshift.automations.flyout.teamLabel', {
    defaultMessage: 'Team',
  }),
  none: i18n.translate('xpack.nightshift.automations.flyout.teamNone', {
    defaultMessage: 'None',
  }),
};

/**
 * The teams an automation belongs to, picked by typing to filter: Active teams first, then
 * Discovered, each with its state mark. Empty reads "None". A saved slug no record matches is
 * still shown, so it is not lost on save.
 */
export const AutomationTeamsField = ({
  teams,
  onChange,
  disabled = false,
}: {
  /** Team slugs. */
  teams: string[];
  onChange: (teams: string[]) => void;
  disabled?: boolean;
}) => {
  const { data } = useOwnershipTeams();
  const groups = useMemo(() => teamGroups(data?.teams ?? []), [data?.teams]);
  const flat = groups.flatMap((group) => group.options ?? []);
  const selected = teams.map(
    (slug) => flat.find((option) => option.value?.slug === slug) ?? { label: slug, key: slug }
  );

  return (
    <EuiComboBox<TeamOption>
      fullWidth
      compressed
      isDisabled={disabled}
      aria-label={teamLabels.team}
      placeholder={teamLabels.none}
      options={groups}
      selectedOptions={selected}
      onChange={(picked) =>
        onChange(picked.map(({ value, key, label }) => value?.slug ?? key ?? label))
      }
      isClearable
      renderOption={(option) =>
        option.value ? (
          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap={false}>
            <EuiFlexItem grow={false}>
              <StateMark state={option.value.confirmed ? 'confirmed' : 'suggested'} />
            </EuiFlexItem>
            <EuiFlexItem css={{ minInlineSize: 0 }}>{option.label}</EuiFlexItem>
            <EuiFlexItem grow={false}>
              <OptionActions
                kind="team"
                id={option.value.slug}
                name={option.label}
                suggested={!option.value.confirmed}
                testSubject="automationTeam"
                onView={closeComboList}
              />
            </EuiFlexItem>
          </EuiFlexGroup>
        ) : (
          option.label
        )
      }
      data-test-subj="automationTeamInput"
    />
  );
};
