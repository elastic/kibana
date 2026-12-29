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
  EuiFlexGroup,
  EuiPopover,
  EuiPopoverFooter,
  EuiSelectable,
  EuiText,
  useEuiTheme,
  type EuiSelectableOption,
} from '@elastic/eui';
import { UserAvatar, type UserProfileWithAvatar } from '@kbn/user-profile-components';
import type { InvestigationSummary } from '@kbn/agentic-investigations-plugin/common';
import {
  useAssignInvestigation,
  useSetInvestigationStatus,
  useSuggestUserProfiles,
} from '@kbn/agentic-investigations-plugin/public';
import { getEbtProps } from '@kbn/ebt-click';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';
import { useKibana } from '../../../hooks/use_kibana';
import { TABLE_TRANSLATIONS as t } from './translations';

type ProfileOption = EuiSelectableOption<{ profile: UserProfileWithAvatar }>;

/** Adds the picked users to an investigation's assignees, keeping the current ones. */
export const withAddedAssignees = (current: readonly string[], picked: readonly string[]) => [
  ...current,
  ...picked.filter((uid) => !current.includes(uid)),
];

const BulkAssign = ({ count, onAssign }: { count: number; onAssign: (uids: string[]) => void }) => {
  const { euiTheme } = useEuiTheme();
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState<UserProfileWithAvatar[]>([]);
  const suggestions = useSuggestUserProfiles(search, { size: 20, enabled: isOpen });
  const draftUids = new Set(draft.map(({ uid }) => uid));
  const suggested = suggestions.data ?? [];
  const suggestedUids = new Set(suggested.map(({ uid }) => uid));
  const options: ProfileOption[] = [
    ...suggested,
    ...draft.filter(({ uid }) => !suggestedUids.has(uid)),
  ].map((profile) => ({
    key: profile.uid,
    label: profile.user.full_name || profile.user.username,
    profile,
    ...(draftUids.has(profile.uid) ? { checked: 'on' as const } : {}),
  }));

  return (
    <EuiPopover
      aria-label={t.bulkAssignAriaLabel}
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      panelPaddingSize="none"
      anchorPosition="downLeft"
      ownFocus
      button={
        <EuiButtonEmpty
          size="xs"
          flush="both"
          iconType="user"
          onClick={() => {
            setDraft([]);
            setIsOpen((open) => !open);
          }}
          {...getEbtProps({
            action: NIGHTSHIFT_EBT_ACTIONS.OPEN_BULK_ASSIGN,
            element: NIGHTSHIFT_EBT_ELEMENTS.INVESTIGATIONS_LIST,
          })}
          data-test-subj="nightshiftInvestigationsTableBulkAssign"
        >
          {t.bulkAssign}
        </EuiButtonEmpty>
      }
    >
      <EuiSelectable<{ profile: UserProfileWithAvatar }>
        aria-label={t.bulkAssignAriaLabel}
        searchable
        isPreFiltered
        isLoading={suggestions.isLoading}
        searchProps={{ placeholder: t.bulkAssignSearch, compressed: true, onChange: setSearch }}
        options={options}
        height={240}
        listProps={{ rowHeight: 40, bordered: false }}
        renderOption={({ label, profile }) => (
          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
            <UserAvatar user={profile.user} avatar={profile.data.avatar} size="s" />
            <span className="eui-textTruncate">{label}</span>
          </EuiFlexGroup>
        )}
        onChange={(next) =>
          setDraft(next.filter(({ checked }) => checked === 'on').map(({ profile }) => profile))
        }
      >
        {(list, searchField) => (
          <div css={{ width: 320 }}>
            <div css={{ padding: euiTheme.size.s }}>{searchField}</div>
            <EuiText size="xs" color="subdued" css={{ padding: `0 ${euiTheme.size.m}` }}>
              {t.bulkAssignHelp(count)}
            </EuiText>
            <div css={{ padding: euiTheme.size.s }}>{list}</div>
            <EuiPopoverFooter paddingSize="s">
              <EuiButton
                size="s"
                fullWidth
                disabled={draft.length === 0}
                onClick={() => {
                  onAssign(draft.map(({ uid }) => uid));
                  setIsOpen(false);
                }}
                {...getEbtProps({
                  action: NIGHTSHIFT_EBT_ACTIONS.ASSIGN_INVESTIGATION,
                  element: NIGHTSHIFT_EBT_ELEMENTS.INVESTIGATIONS_LIST,
                  detail: 'bulk',
                })}
                data-test-subj="nightshiftInvestigationsTableBulkAssignApply"
              >
                {t.bulkAssign}
              </EuiButton>
            </EuiPopoverFooter>
          </div>
        )}
      </EuiSelectable>
    </EuiPopover>
  );
};

export const BulkActions = ({
  selected,
  onDone,
}: {
  selected: InvestigationSummary[];
  onDone: (clearSelection: boolean) => void;
}) => {
  const { notifications } = useKibana().services;
  const assignInvestigation = useAssignInvestigation();
  const setStatus = useSetInvestigationStatus();
  const closable = selected.filter(({ metadata }) => metadata.status !== 'closed');
  const reopenable = selected.filter(({ metadata }) => metadata.status === 'closed');

  const run = async (requests: Array<Promise<unknown>>, clearSelection: boolean) => {
    const results = await Promise.allSettled(requests);
    const failed = results.filter(({ status }) => status === 'rejected').length;
    if (failed > 0) {
      notifications.toasts.addWarning(t.bulkFailed(failed));
    }
    onDone(clearSelection);
  };

  const assign = (uids: string[]) =>
    run(
      selected.flatMap(({ id, metadata }) => {
        const current = metadata.assignees ?? [];
        const next = withAddedAssignees(current, uids);
        return next.length > current.length
          ? [assignInvestigation.mutateAsync({ investigationId: id, assignees: next })]
          : [];
      }),
      false
    );

  const changeStatus = (items: InvestigationSummary[], status: 'open' | 'closed') =>
    run(
      items.map(({ id }) =>
        setStatus.mutateAsync({
          investigationId: id,
          body: status === 'closed' ? { status, expected_proposal_ids: [] } : { status },
        })
      ),
      true
    );

  return (
    <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false}>
      <EuiText
        size="xs"
        css={{ whiteSpace: 'nowrap' }}
        data-test-subj="nightshiftInvestigationsTableSelected"
      >
        <strong>{t.selected(selected.length)}</strong>
      </EuiText>
      <BulkAssign count={selected.length} onAssign={assign} />
      <EuiButtonEmpty
        size="xs"
        flush="both"
        iconType="check"
        isDisabled={closable.length === 0}
        onClick={() => changeStatus(closable, 'closed')}
        {...getEbtProps({
          action: NIGHTSHIFT_EBT_ACTIONS.CLOSE_INVESTIGATION,
          element: NIGHTSHIFT_EBT_ELEMENTS.INVESTIGATIONS_LIST,
          detail: 'bulk',
        })}
        data-test-subj="nightshiftInvestigationsTableBulkClose"
      >
        {t.bulkClose}
      </EuiButtonEmpty>
      <EuiButtonEmpty
        size="xs"
        flush="both"
        iconType="refresh"
        isDisabled={reopenable.length === 0}
        onClick={() => changeStatus(reopenable, 'open')}
        {...getEbtProps({
          action: NIGHTSHIFT_EBT_ACTIONS.OPEN_INVESTIGATION,
          element: NIGHTSHIFT_EBT_ELEMENTS.INVESTIGATIONS_LIST,
          detail: 'bulk',
        })}
        data-test-subj="nightshiftInvestigationsTableBulkReopen"
      >
        {t.bulkReopen}
      </EuiButtonEmpty>
    </EuiFlexGroup>
  );
};
