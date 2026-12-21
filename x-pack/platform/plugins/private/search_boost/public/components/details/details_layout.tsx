/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactNode } from 'react';
import React, { useMemo } from 'react';
import { useHistory } from 'react-router-dom';
import type { IconType } from '@elastic/eui';
import { EuiSpacer } from '@elastic/eui';
import type { AppHeaderBadge, AppHeaderMenu } from '@kbn/app-header';
import { AppHeader } from '@kbn/app-header';
import type { BoostProfileType } from '../../../common/types';
import { DELETE_LABEL, DUPLICATE_LABEL, PROFILE_TYPE_LABELS } from '../../translations';
import { PageContent } from '../page_content';

export interface DetailsParent {
  label: string;
  path: string;
}

/** An action in the header's overflow menu. */
export interface DetailsHeaderAction {
  id: string;
  label: string;
  iconType: IconType;
  run: () => void;
  isDestructive?: boolean;
  /** Disables the action, explaining why in its tooltip. */
  disabledReason?: string;
  testId: string;
}

export const getDeleteHeaderAction = ({
  run,
  disabledReason,
  testId,
}: Pick<DetailsHeaderAction, 'run' | 'disabledReason' | 'testId'>): DetailsHeaderAction => ({
  id: 'delete',
  label: DELETE_LABEL,
  iconType: 'trash',
  isDestructive: true,
  run,
  disabledReason,
  testId,
});

export const getDuplicateHeaderAction = ({
  run,
  testId,
}: Pick<DetailsHeaderAction, 'run' | 'testId'>): DetailsHeaderAction => ({
  id: 'duplicate',
  label: DUPLICATE_LABEL,
  iconType: 'copy',
  run,
  testId,
});

export const getEditHeaderAction = ({
  label,
  run,
  testId,
}: Pick<DetailsHeaderAction, 'label' | 'run' | 'testId'>): DetailsHeaderAction => ({
  id: 'edit',
  label,
  iconType: 'pencil',
  run,
  testId,
});

interface DetailsLayoutProps {
  title: string;
  parent: DetailsParent;
  showsHeader: boolean;
  type?: BoostProfileType;
  statusBadge?: string;
  /** Memoized, like the header's other props. Empty when the user can't edit. */
  actions?: readonly DetailsHeaderAction[];
  /** A button beside the overflow menu. Memoized, and left out when the user can't edit. */
  primaryAction?: DetailsHeaderAction;
  children: ReactNode;
}

/** A rule's or profile's details page: its header and, below it, the page at the standard width. */
export const DetailsLayout = ({
  title,
  parent,
  showsHeader,
  type,
  statusBadge,
  actions,
  primaryAction,
  children,
}: DetailsLayoutProps) => {
  const history = useHistory();
  // `AppHeader` is memoized, so its props keep their identity between renders.
  const back = useMemo(
    () => ({ label: parent.label, href: history.createHref({ pathname: parent.path }) }),
    [history, parent.label, parent.path]
  );
  const badges = useMemo(
    (): AppHeaderBadge[] =>
      type
        ? [
            { label: PROFILE_TYPE_LABELS[type] },
            ...(statusBadge ? [{ label: statusBadge, color: 'default' as const }] : []),
          ]
        : [],
    [type, statusBadge]
  );
  const menu = useMemo(
    (): AppHeaderMenu | undefined =>
      actions?.length || primaryAction
        ? {
            items: actions?.map(
              ({ id, label, iconType, run, isDestructive, disabledReason, testId }) => ({
                id,
                label,
                iconType,
                overflow: true,
                isDestructive,
                disableButton: disabledReason !== undefined,
                tooltipContent: disabledReason,
                testId,
                run,
              })
            ),
            primaryActionItem: primaryAction && {
              id: primaryAction.id,
              label: primaryAction.label,
              iconType: primaryAction.iconType,
              testId: primaryAction.testId,
              run: primaryAction.run,
            },
          }
        : undefined,
    [actions, primaryAction]
  );

  return (
    <>
      {showsHeader && (
        <>
          <AppHeader title={title} back={back} badges={badges} menu={menu} spacing="bleed" />
          <EuiSpacer size="l" />
        </>
      )}
      <PageContent>{children}</PageContent>
    </>
  );
};
