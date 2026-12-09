/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButtonIcon, EuiToolTip } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { KnownState } from '../../ownership/ownership_model';
import { StateMark } from '../../ownership/state_badge';
import type { KnowledgeNode } from './knowledge_graph';

export const ENTRY_STATES: readonly KnownState[] = ['confirmed', 'known', 'suggested'];

export const isEntryState = (value: string): value is KnownState =>
  (ENTRY_STATES as readonly string[]).includes(value);

/** The word for a state in the search pill: "Confirmed", "Known", "Suggested". */
export const entryStateLabel = (state: KnownState): string =>
  state === 'confirmed'
    ? i18n.translate('xpack.nightshift.knowledge.state.confirmed', { defaultMessage: 'Confirmed' })
    : state === 'known'
      ? i18n.translate('xpack.nightshift.knowledge.state.known', { defaultMessage: 'Known' })
      : i18n.translate('xpack.nightshift.knowledge.state.suggested', {
          defaultMessage: 'Discovered',
        });

/** What the mark's tooltip and accessible name say: "Known: seen in data". */
export const entryStateName = (state: KnownState): string =>
  state === 'known'
    ? i18n.translate('xpack.nightshift.knowledge.state.knownName', {
        defaultMessage: 'Known: seen in data',
      })
    : entryStateLabel(state);

const ICONS: Record<KnownState, { type: string; color: string }> = {
  confirmed: { type: 'checkCircleFill', color: 'success' },
  known: { type: 'checkCircle', color: 'primary' },
  suggested: { type: 'dashedCircle', color: 'subdued' },
};

export interface StateFilterActions {
  isActive: (state: KnownState) => boolean;
  toggle: (state: KnownState) => void;
}

/**
 * A team's or service's state next to its name. Other types and entries with no ownership record
 * show nothing. With `filter`, clicking it shows only entries in that state; click again to undo.
 */
export const EntryState = ({
  node,
  filter,
}: {
  node: KnowledgeNode;
  filter?: StateFilterActions;
}) => {
  const state = node.state;
  if (!state || (node.kind !== 'team' && node.kind !== 'service')) {
    return null;
  }
  const name = entryStateName(state);
  if (!filter) {
    return <StateMark state={state} label={name} testSubject={`nightshiftEntryState-${node.id}`} />;
  }
  const active = filter.isActive(state);
  const hint = active
    ? i18n.translate('xpack.nightshift.knowledge.state.clickUndo', {
        defaultMessage: 'Showing only {state}. Click to remove the filter',
        values: { state: entryStateLabel(state).toLowerCase() },
      })
    : i18n.translate('xpack.nightshift.knowledge.state.clickFilter', {
        defaultMessage: 'Click to show only {state}',
        values: { state: entryStateLabel(state).toLowerCase() },
      });
  const icon = ICONS[state];
  return (
    <EuiToolTip
      content={
        <>
          <div>{name}</div>
          <div>{hint}</div>
        </>
      }
      disableScreenReaderOutput
    >
      <EuiButtonIcon
        iconType={icon.type}
        color={icon.color === 'success' ? 'success' : icon.color === 'primary' ? 'primary' : 'text'}
        iconSize="m"
        size="xs"
        aria-label={`${name}. ${hint}`}
        aria-pressed={active}
        onClick={() => filter.toggle(state)}
        data-test-subj={`nightshiftEntryState-${node.id}`}
      />
    </EuiToolTip>
  );
};
