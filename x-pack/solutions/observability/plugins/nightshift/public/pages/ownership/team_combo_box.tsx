/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButtonEmpty,
  EuiComboBox,
  EuiFlexGroup,
  EuiFlexItem,
  EuiText,
  type EuiComboBoxOptionOption,
} from '@elastic/eui';
import { isAccepted, type OwnershipTeam } from '@kbn/nightshift-investigations-plugin/common';
import { i18n } from '@kbn/i18n';
import React, { useMemo, useState } from 'react';
import { useCreateAction } from './filter_empty_states';
import { closeComboList, OptionActions } from './option_actions';
import { StateMark } from './state_badge';

export interface TeamOption {
  slug: string;
  confirmed: boolean;
  services: number;
}

/** The tab's name: confirmed teams (and known ones, which teams do not have) are Active. */
const CONFIRMED = i18n.translate('xpack.nightshift.teamComboBox.active', {
  defaultMessage: 'Active',
});
const SUGGESTED = i18n.translate('xpack.nightshift.teamComboBox.suggested', {
  defaultMessage: 'Discovered',
});
/** Teams for the combo box: Active (confirmed), then Discovered, each by name; dismissed ones are left out. */
export const teamGroups = (
  teams: readonly OwnershipTeam[],
  { exclude, confirmedOnly = false }: { exclude?: string; confirmedOnly?: boolean } = {}
): Array<EuiComboBoxOptionOption<TeamOption>> => {
  const options = teams
    .filter(({ slug, status }) => slug !== exclude && status !== 'dismissed')
    .filter(({ status }) => !confirmedOnly || isAccepted(status))
    .map(({ slug, name, status, services }): EuiComboBoxOptionOption<TeamOption> => ({
      label: name,
      key: slug,
      value: { slug, confirmed: isAccepted(status), services: services?.length ?? 0 },
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const confirmed = options.filter((option) => option.value?.confirmed);
  const suggested = options.filter((option) => !option.value?.confirmed);
  return [
    ...(confirmed.length ? [{ label: CONFIRMED, options: confirmed }] : []),
    ...(suggested.length ? [{ label: SUGGESTED, options: suggested }] : []),
  ];
};

/**
 * One team, picked by typing to filter: Active teams first, then Discovered, each with its state
 * mark and its service count in muted text. A stored value no team matches is still shown.
 */
export const TeamComboBox = ({
  teams,
  value,
  onChange,
  exclude,
  confirmedOnly,
  placeholder,
  ariaLabel,
  testSubject,
}: {
  teams: readonly OwnershipTeam[];
  /** A team's slug (or, for an old stored value, its name). */
  value: string | undefined;
  onChange: (slug: string | undefined) => void;
  exclude?: string;
  confirmedOnly?: boolean;
  placeholder?: string;
  ariaLabel: string;
  testSubject: string;
}) => {
  const groups = useMemo(
    () => teamGroups(teams, { exclude, confirmedOnly }),
    [teams, exclude, confirmedOnly]
  );
  const [search, setSearch] = useState('');
  const create = useCreateAction('team');
  const flat = groups.flatMap((group) => group.options ?? []);
  const selected = value
    ? [
        flat.find((option) => option.value?.slug === value || option.label === value) ?? {
          label: value,
          key: value,
        },
      ]
    : [];
  const unmatched =
    search.trim().length > 0 &&
    !flat.some((option) => option.label.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <>
      <EuiComboBox<TeamOption>
        fullWidth
        compressed
        singleSelection={{ asPlainText: true }}
        placeholder={placeholder}
        options={groups}
        onSearchChange={setSearch}
        selectedOptions={selected}
        onChange={(picked) => onChange(picked[0]?.value?.slug ?? undefined)}
        isClearable
        aria-label={ariaLabel}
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
                  testSubject={testSubject}
                  onView={closeComboList}
                />
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiText size="xs" color="subdued">
                  {i18n.translate('xpack.nightshift.teamComboBox.services', {
                    defaultMessage: '{count, plural, one {# service} other {# services}}',
                    values: { count: option.value.services },
                  })}
                </EuiText>
              </EuiFlexItem>
            </EuiFlexGroup>
          ) : (
            option.label
          )
        }
        data-test-subj={testSubject}
      />
      {create && unmatched ? (
        <EuiButtonEmpty
          size="xs"
          flush="left"
          iconType="plusCircle"
          onClick={() => create.onCreate(search.trim())}
          data-test-subj={`${testSubject}Create`}
        >
          {create.label}
        </EuiButtonEmpty>
      ) : null}
    </>
  );
};
