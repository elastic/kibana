/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButtonIcon, EuiToolTip } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { FilterKey } from './facets';
import type { StateFilterActions } from './entry_state';
import type { KnowledgeNode } from './knowledge_graph';

/**
 * What "filter by this entry" sets: a team is the team filter, a service the service filter, and
 * anything else (a runbook, a postmortem, a query) is `related:` — the entries linked to or from it.
 */
export const entryFilter = (node: KnowledgeNode): { key: FilterKey; value: string } =>
  node.kind === 'team' && node.teamSlug
    ? { key: 'team', value: node.teamSlug }
    : node.kind === 'service'
      ? { key: 'service', value: node.service ?? node.label }
      : { key: 'related', value: node.id };

export interface EntryFilterActions {
  /** Whether the wiki is already filtered by this entry. */
  isActive: (node: KnowledgeNode) => boolean;
  toggle: (node: KnowledgeNode) => void;
  /** Clicking a team's or service's state icon: show only that state. */
  state?: StateFilterActions;
}

/** The one icon for "filter by this entry", the same wherever an entry appears. */
export const FilterByEntryButton = ({
  node,
  active,
  onToggle,
  size = 'xs',
  className,
}: {
  node: KnowledgeNode;
  active: boolean;
  onToggle: () => void;
  size?: 'xs' | 's';
  className?: string;
}) => {
  const label = active
    ? i18n.translate('xpack.nightshift.knowledge.entryFilter.remove', {
        defaultMessage: 'Remove the filter by {title}',
        values: { title: node.label },
      })
    : i18n.translate('xpack.nightshift.knowledge.entryFilter.add', {
        defaultMessage: 'Filter by {title}',
        values: { title: node.label },
      });
  return (
    <EuiToolTip content={label} disableScreenReaderOutput>
      <EuiButtonIcon
        iconType="filter"
        size={size}
        color={active ? 'primary' : 'text'}
        aria-label={label}
        aria-pressed={active}
        className={className}
        onClick={(event: React.MouseEvent) => {
          event.stopPropagation();
          onToggle();
        }}
        data-test-subj={`nightshiftKnowledgeFilterEntry-${node.id}`}
      />
    </EuiToolTip>
  );
};
