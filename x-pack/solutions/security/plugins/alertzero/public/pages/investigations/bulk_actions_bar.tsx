/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import type { EuiContextMenuPanelDescriptor } from '@elastic/eui';
import {
  EuiBadge,
  EuiButton,
  EuiButtonEmpty,
  EuiContextMenu,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPopover,
  EuiPopoverFooter,
  EuiText,
} from '@elastic/eui';
import { UserProfilesSelectable } from '@kbn/user-profile-components';
import type { UserProfileWithAvatar } from '@kbn/user-profile-components';
import { SEVERITY_COLORS, SEVERITY_LABELS } from '@kbn/agentic-investigations-common';
import type { InvestigationSeverity } from '@kbn/agentic-investigations-plugin/common';
import { useSuggestUserProfiles } from '@kbn/agentic-investigations-plugin/public';
import { MAX_BULK_SELECTION } from './bulk_actions';
import { HEATMAP_SEVERITIES } from './count_heatmap_scale';
import { STATUS_COLORS } from './status_badge';
import { QUEUE_STATUSES } from './queue_state';
import { BULK, STATUS_LABELS } from './translations';

const ASSIGN_PANEL_WIDTH = 280;
const MENU_PANEL_WIDTH = 240;
const SUGGESTION_COUNT = 20;

const PANEL_ID = { root: 0, status: 1, severity: 2, assign: 3 } as const;

export interface BulkActionsBarProps {
  selectedCount: number;
  /** True while a bulk action is being applied, which disables the controls. */
  isRunning: boolean;
  /** Called with the user profile uids to set as the assignees of every selected row. */
  onAssign: (assignees: string[]) => void;
  onSetStatus: (status: 'open' | 'closed') => void;
  onSetSeverity: (severity: InvestigationSeverity) => void;
  onClear: () => void;
}

/**
 * The selection's controls, beside the Showing count: an "N selected" menu with Change status,
 * Change severity and Assign, then Clear selection.
 */
export const BulkActionsBar: React.FC<BulkActionsBarProps> = ({
  selectedCount,
  isRunning,
  onAssign,
  onSetStatus,
  onSetSeverity,
  onClear,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const close = useCallback(() => setIsOpen(false), []);
  const run = useCallback(
    (action: () => void) => () => {
      close();
      action();
    },
    [close]
  );

  const [searchTerm, setSearchTerm] = useState('');
  const [assignees, setAssignees] = useState<UserProfileWithAvatar[]>([]);
  const suggestions = useSuggestUserProfiles(searchTerm, {
    size: SUGGESTION_COUNT,
    enabled: isOpen,
  });

  const panels = useMemo((): EuiContextMenuPanelDescriptor[] => {
    const applyAssignees = () => {
      close();
      onAssign(assignees.map(({ uid }) => uid));
      setAssignees([]);
    };

    return [
      {
        id: PANEL_ID.root,
        items: [
          {
            name: BULK.setStatus,
            panel: PANEL_ID.status,
            'data-test-subj': 'alertzeroInvestigationsBulkStatus',
          },
          {
            name: BULK.setSeverity,
            panel: PANEL_ID.severity,
            'data-test-subj': 'alertzeroInvestigationsBulkSeverity',
          },
          {
            name: BULK.assign,
            panel: PANEL_ID.assign,
            'data-test-subj': 'alertzeroInvestigationsBulkAssign',
          },
        ],
      },
      {
        id: PANEL_ID.status,
        title: BULK.setStatus,
        width: MENU_PANEL_WIDTH,
        items: QUEUE_STATUSES.map((status) => ({
          name: <EuiBadge color={STATUS_COLORS[status]}>{STATUS_LABELS[status]}</EuiBadge>,
          onClick: run(() => onSetStatus(status)),
          'data-test-subj': `alertzeroInvestigationsBulkStatus-${status}`,
        })),
      },
      {
        id: PANEL_ID.severity,
        title: BULK.setSeverity,
        width: MENU_PANEL_WIDTH,
        items: HEATMAP_SEVERITIES.map((severity) => ({
          name: <EuiBadge color={SEVERITY_COLORS[severity]}>{SEVERITY_LABELS[severity]}</EuiBadge>,
          onClick: run(() => onSetSeverity(severity)),
          'data-test-subj': `alertzeroInvestigationsBulkSeverity-${severity}`,
        })),
      },
      {
        id: PANEL_ID.assign,
        title: BULK.assign,
        width: ASSIGN_PANEL_WIDTH,
        content: (
          <>
            <UserProfilesSelectable
              selectedOptions={assignees}
              options={suggestions.data ?? []}
              onChange={(next) =>
                setAssignees(next.flatMap((profile) => (profile ? [profile] : [])))
              }
              onSearchChange={setSearchTerm}
              isLoading={suggestions.isFetching}
              searchPlaceholder={BULK.searchUsers}
              data-test-subj="alertzeroInvestigationsBulkAssignSelectable"
            />
            <EuiPopoverFooter paddingSize="s">
              <EuiText size="xs" color="subdued">
                <p>{BULK.assignHelp}</p>
              </EuiText>
              <EuiButton
                size="s"
                fullWidth
                onClick={applyAssignees}
                isDisabled={assignees.length === 0}
                data-test-subj="alertzeroInvestigationsBulkAssignApply"
              >
                {BULK.assignApply(selectedCount)}
              </EuiButton>
            </EuiPopoverFooter>
          </>
        ),
      },
    ];
  }, [
    assignees,
    close,
    onAssign,
    onSetSeverity,
    onSetStatus,
    run,
    selectedCount,
    suggestions.data,
    suggestions.isFetching,
  ]);

  return (
    <EuiFlexGroup
      gutterSize="s"
      alignItems="center"
      responsive={false}
      role="group"
      aria-label={BULK.ariaLabel}
      data-test-subj="alertzeroInvestigationsBulkBar"
    >
      <EuiFlexItem grow={false}>
        <EuiPopover
          isOpen={isOpen}
          closePopover={close}
          panelPaddingSize="none"
          aria-label={BULK.selected(selectedCount)}
          button={
            <EuiButtonEmpty
              size="xs"
              iconType="chevronSingleDown"
              iconSide="right"
              onClick={() => setIsOpen((open) => !open)}
              isDisabled={isRunning}
              isLoading={isRunning}
              data-test-subj="alertzeroInvestigationsBulkActions"
            >
              {BULK.selected(selectedCount)}
            </EuiButtonEmpty>
          }
        >
          <EuiContextMenu initialPanelId={PANEL_ID.root} panels={panels} />
        </EuiPopover>
      </EuiFlexItem>
      {selectedCount >= MAX_BULK_SELECTION && (
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued" data-test-subj="alertzeroInvestigationsBulkLimit">
            {BULK.limitReached(MAX_BULK_SELECTION)}
          </EuiText>
        </EuiFlexItem>
      )}
      <EuiFlexItem grow={false}>
        <EuiButtonEmpty
          size="xs"
          color="danger"
          iconType="cross"
          onClick={onClear}
          isDisabled={isRunning}
          data-test-subj="alertzeroInvestigationsBulkClear"
        >
          {BULK.clear}
        </EuiButtonEmpty>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};
