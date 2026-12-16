/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useState } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiContextMenuItem,
  EuiContextMenuPanel,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHealth,
  EuiPanel,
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
import { BULK, STATUS_LABELS } from './translations';

const SETTABLE_STATUSES = ['open', 'closed'] as const;
const ASSIGN_POPOVER_WIDTH = 280;
const SUGGESTION_COUNT = 20;

type OpenMenu = 'assign' | 'status' | 'severity' | null;

export interface BulkActionsBarProps {
  selectedCount: number;
  /** True while a bulk action is being applied, which disables the bar. */
  isRunning: boolean;
  /** Called with the user profile uids to set as the assignees of every selected row. */
  onAssign: (assignees: string[]) => void;
  onSetStatus: (status: 'open' | 'closed') => void;
  onSetSeverity: (severity: InvestigationSeverity) => void;
  onClear: () => void;
}

/** The actions on the selected rows, shown above the table while any row is selected. */
export const BulkActionsBar: React.FC<BulkActionsBarProps> = ({
  selectedCount,
  isRunning,
  onAssign,
  onSetStatus,
  onSetSeverity,
  onClear,
}) => {
  const [openMenu, setOpenMenu] = useState<OpenMenu>(null);
  const close = useCallback(() => setOpenMenu(null), []);
  const toggle = (menu: Exclude<OpenMenu, null>) => () =>
    setOpenMenu((current) => (current === menu ? null : menu));
  const run = (action: () => void) => () => {
    close();
    action();
  };

  const [searchTerm, setSearchTerm] = useState('');
  const [assignees, setAssignees] = useState<UserProfileWithAvatar[]>([]);
  const suggestions = useSuggestUserProfiles(searchTerm, {
    size: SUGGESTION_COUNT,
    enabled: openMenu === 'assign',
  });

  const applyAssignees = () => {
    close();
    onAssign(assignees.map(({ uid }) => uid));
    setAssignees([]);
  };

  return (
    <EuiPanel
      color="subdued"
      paddingSize="s"
      hasBorder
      role="region"
      aria-label={BULK.ariaLabel}
      data-test-subj="alertzeroInvestigationsBulkBar"
    >
      <EuiFlexGroup gutterSize="s" alignItems="center" wrap responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiText size="s" aria-live="polite" data-test-subj="alertzeroInvestigationsBulkCount">
            <strong>{BULK.selected(selectedCount)}</strong>
            {selectedCount >= MAX_BULK_SELECTION && ` ${BULK.limitReached(MAX_BULK_SELECTION)}`}
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiPopover
            isOpen={openMenu === 'status'}
            closePopover={close}
            panelPaddingSize="none"
            aria-label={BULK.setStatus}
            button={
              <EuiButtonEmpty
                size="s"
                iconType="chevronSingleDown"
                iconSide="right"
                onClick={toggle('status')}
                isDisabled={isRunning}
                data-test-subj="alertzeroInvestigationsBulkStatus"
              >
                {BULK.setStatus}
              </EuiButtonEmpty>
            }
          >
            <EuiContextMenuPanel
              items={SETTABLE_STATUSES.map((status) => (
                <EuiContextMenuItem
                  key={status}
                  onClick={run(() => onSetStatus(status))}
                  data-test-subj={`alertzeroInvestigationsBulkStatus-${status}`}
                >
                  {STATUS_LABELS[status]}
                </EuiContextMenuItem>
              ))}
            />
          </EuiPopover>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiPopover
            isOpen={openMenu === 'severity'}
            closePopover={close}
            panelPaddingSize="none"
            aria-label={BULK.setSeverity}
            button={
              <EuiButtonEmpty
                size="s"
                iconType="chevronSingleDown"
                iconSide="right"
                onClick={toggle('severity')}
                isDisabled={isRunning}
                data-test-subj="alertzeroInvestigationsBulkSeverity"
              >
                {BULK.setSeverity}
              </EuiButtonEmpty>
            }
          >
            <EuiContextMenuPanel
              items={HEATMAP_SEVERITIES.map((severity) => (
                <EuiContextMenuItem
                  key={severity}
                  onClick={run(() => onSetSeverity(severity))}
                  data-test-subj={`alertzeroInvestigationsBulkSeverity-${severity}`}
                >
                  <EuiHealth color={SEVERITY_COLORS[severity]}>
                    {SEVERITY_LABELS[severity]}
                  </EuiHealth>
                </EuiContextMenuItem>
              ))}
            />
          </EuiPopover>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiPopover
            isOpen={openMenu === 'assign'}
            closePopover={close}
            panelPaddingSize="s"
            aria-label={BULK.assign}
            button={
              <EuiButtonEmpty
                size="s"
                iconType="user"
                onClick={toggle('assign')}
                isDisabled={isRunning}
                data-test-subj="alertzeroInvestigationsBulkAssign"
              >
                {BULK.assign}
              </EuiButtonEmpty>
            }
          >
            <div css={{ width: ASSIGN_POPOVER_WIDTH }}>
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
            </div>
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
          </EuiPopover>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty
            size="s"
            color="text"
            iconType="cross"
            onClick={onClear}
            isDisabled={isRunning}
            isLoading={isRunning}
            data-test-subj="alertzeroInvestigationsBulkClear"
          >
            {BULK.clear}
          </EuiButtonEmpty>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiPanel>
  );
};
