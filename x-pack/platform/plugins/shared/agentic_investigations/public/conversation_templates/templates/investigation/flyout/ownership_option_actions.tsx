/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiIcon, EuiToolTip } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useCanManageInvestigations } from '../../../../investigations/hooks/use_can_manage_investigations';
import {
  getTeamProvider,
  refreshServices,
  refreshTeams,
  type OwnershipObjectRef,
} from '../../../../investigations/team_provider';
import { useOpenOwnershipObject } from './use_open_ownership_object';

const stop = (event: React.SyntheticEvent) => {
  // The row is a choice; these act on the record and leave the selection alone.
  event.stopPropagation();
};

const RowAction = ({
  onAct,
  children,
  ...rest
}: React.HTMLAttributes<HTMLSpanElement> & {
  onAct: () => void;
  'aria-label': string;
  'data-test-subj': string;
}) => (
  <span
    role="button"
    tabIndex={0}
    css={{ display: 'inline-flex', cursor: 'pointer', alignItems: 'center' }}
    onMouseDown={stop}
    onClick={(event) => {
      stop(event);
      onAct();
    }}
    onKeyDown={(event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        stop(event);
        onAct();
      }
    }}
    {...rest}
  >
    {children}
  </span>
);

/**
 * In a picker row: "Confirm" on a suggested team or service when the provider can confirm it,
 * and "View" to open it in its flyout. Neither selects the row.
 */
export const OwnershipOptionActions = ({
  target,
  name,
  suggested,
  onConfirmed,
  testSubj,
}: {
  target: OwnershipObjectRef;
  name: string;
  suggested: boolean;
  /** The record is confirmed now, so the picker can show it so at once. */
  onConfirmed: (id: string) => void;
  testSubj: string;
}) => {
  const open = useOpenOwnershipObject();
  const canManage = useCanManageInvestigations();
  const provider = getTeamProvider();
  const confirmFn = target.kind === 'team' ? provider?.confirmTeam : provider?.confirmService;
  const canConfirm = suggested && canManage && confirmFn !== undefined;
  const view =
    target.kind === 'team'
      ? i18n.translate('xpack.agenticInvestigations.optionActions.viewTeam', {
          defaultMessage: 'View team',
        })
      : i18n.translate('xpack.agenticInvestigations.optionActions.viewService', {
          defaultMessage: 'View service',
        });
  const confirm = async () => {
    try {
      if (target.kind === 'team') {
        await provider!.confirmTeam!(target.id, name);
        refreshTeams();
      } else {
        await provider!.confirmService!(target.id);
        refreshServices();
      }
      onConfirmed(target.id);
    } catch {
      // The provider tells the person what failed.
    }
  };
  return (
    <span css={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
      {canConfirm ? (
        <RowAction
          onAct={() => void confirm()}
          aria-label={i18n.translate('xpack.agenticInvestigations.optionActions.confirmLabel', {
            defaultMessage: 'Confirm {name}',
            values: { name },
          })}
          data-test-subj={`${testSubj}-confirm-${target.id}`}
        >
          <span css={{ fontSize: 12, textDecoration: 'underline' }}>
            {i18n.translate('xpack.agenticInvestigations.optionActions.confirm', {
              defaultMessage: 'Confirm',
            })}
          </span>
        </RowAction>
      ) : null}
      {provider?.openObject ? (
        <EuiToolTip content={view} disableScreenReaderOutput>
          <RowAction
            onAct={() => open(target)}
            aria-label={view}
            data-test-subj={`${testSubj}-view-${target.id}`}
          >
            <EuiIcon type="eye" size="s" color="subdued" aria-hidden />
          </RowAction>
        </EuiToolTip>
      ) : null}
    </span>
  );
};
