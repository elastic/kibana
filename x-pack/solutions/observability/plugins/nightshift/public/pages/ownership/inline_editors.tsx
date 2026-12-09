/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiComboBox, EuiFieldText, EuiSuperSelect } from '@elastic/eui';
import type { OwnershipTeam } from '@kbn/nightshift-investigations-plugin/common';
import React from 'react';
import type { InlineEdit } from './field_row';
import { TeamComboBox } from './team_combo_box';

/**
 * The compact editors a Details row opens in place (see FieldRow): text, tags, a team, a choice.
 * Each returns the row's `edit` without its `onSave`, which the flyout adds.
 */

type Editor<V> = Omit<InlineEdit<V>, 'onSave'>;

/** One line of text (Slack, email, PagerDuty), checked as it is typed. */
export const textEditor = ({
  value,
  label,
  placeholder,
  validate,
  testSubject,
}: {
  value: string | undefined;
  label: string;
  placeholder?: string;
  validate?: (value: string) => string | undefined;
  testSubject: string;
}): Editor<string> => ({
  value: value ?? '',
  enterSaves: true,
  validate,
  render: (draft, setDraft) => (
    <EuiFieldText
      compressed
      fullWidth
      autoFocus
      value={draft}
      placeholder={placeholder}
      isInvalid={Boolean(validate?.(draft))}
      aria-label={label}
      onChange={(event) => setDraft(event.target.value)}
      data-test-subj={testSubject}
    />
  ),
});

/** Several values as tags (aliases, telemetry names): type one and press Enter to add it. */
export const tagsEditor = ({
  value,
  label,
  placeholder,
  options = [],
  testSubject,
}: {
  value: readonly string[] | undefined;
  label: string;
  placeholder?: string;
  /** Values to pick from, besides typing a new one. */
  options?: readonly string[];
  testSubject: string;
}): Editor<string[]> => ({
  value: [...(value ?? [])],
  render: (draft, setDraft) => (
    <EuiComboBox
      compressed
      fullWidth
      autoFocus
      delimiter=","
      noSuggestions={options.length === 0}
      placeholder={placeholder}
      options={options.map((option) => ({ label: option }))}
      selectedOptions={draft.map((option) => ({ label: option }))}
      onChange={(picked) => setDraft(picked.map((option) => option.label))}
      onCreateOption={(created) => {
        const next = created.trim();
        if (next && !draft.includes(next)) {
          setDraft([...draft, next]);
        }
      }}
      aria-label={label}
      data-test-subj={testSubject}
    />
  ),
});

/** A team, searched by name, Active teams before Suggested ones. */
export const teamEditor = ({
  value,
  teams,
  exclude,
  label,
  testSubject,
}: {
  value: string | undefined;
  teams: readonly OwnershipTeam[];
  /** The team itself, for its fallback. */
  exclude?: string;
  label: string;
  testSubject: string;
}): Editor<string> => ({
  value: value ?? '',
  render: (draft, setDraft) => (
    <TeamComboBox
      teams={teams}
      exclude={exclude}
      value={draft || undefined}
      onChange={(slug) => setDraft(slug ?? '')}
      placeholder={label}
      ariaLabel={label}
      testSubject={testSubject}
    />
  ),
});

/** One of a few values. */
export const choiceEditor = <V extends string>({
  value,
  choices,
  label,
  testSubject,
}: {
  value: V | undefined;
  choices: ReadonlyArray<{ value: V; label: string }>;
  label: string;
  testSubject: string;
}): Editor<V | undefined> => ({
  value,
  render: (draft, setDraft) => (
    <EuiSuperSelect<V>
      compressed
      fullWidth
      valueOfSelected={draft}
      options={choices.map((choice) => ({
        value: choice.value,
        inputDisplay: choice.label,
        'data-test-subj': `${testSubject}-${choice.value}`,
      }))}
      onChange={setDraft}
      placeholder={label}
      aria-label={label}
      data-test-subj={testSubject}
    />
  ),
});
