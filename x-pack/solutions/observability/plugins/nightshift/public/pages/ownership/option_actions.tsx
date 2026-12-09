/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiIcon, EuiToolTip } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React from 'react';
import { useOpenObjectInPlace } from './use_open_object_in_place';
import {
  useConfirmOwnershipRecord,
  type OwnershipRecordKind,
} from './use_confirm_ownership_record';

const stop = (event: React.SyntheticEvent) => {
  // The row is a choice; these act on the record and leave the selection alone.
  event.stopPropagation();
};

/** A quiet in-row action. A span, not a button: combo box options are buttons themselves. */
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
 * What an option can do besides being chosen: View opens the team's or service's flyout, and
 * Confirm (suggested records only, for people who can manage) confirms it. Neither selects the
 * option.
 */
export const OptionActions = ({
  kind,
  id,
  name,
  suggested,
  testSubject,
}: {
  kind: OwnershipRecordKind;
  id: string;
  name: string;
  suggested: boolean;
  testSubject: string;
}) => {
  const open = useOpenObjectInPlace();
  const { confirm, canManage } = useConfirmOwnershipRecord();
  const view =
    kind === 'team'
      ? i18n.translate('xpack.nightshift.optionActions.viewTeam', { defaultMessage: 'View team' })
      : i18n.translate('xpack.nightshift.optionActions.viewService', {
          defaultMessage: 'View service',
        });
  return (
    <span css={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
      {suggested && canManage ? (
        <RowAction
          onAct={() => void confirm(kind, id, name)}
          aria-label={i18n.translate('xpack.nightshift.optionActions.confirmLabel', {
            defaultMessage: 'Confirm {name}',
            values: { name },
          })}
          data-test-subj={`${testSubject}Confirm-${id}`}
        >
          <span css={{ fontSize: 12, textDecoration: 'underline' }}>
            {i18n.translate('xpack.nightshift.optionActions.confirm', {
              defaultMessage: 'Confirm',
            })}
          </span>
        </RowAction>
      ) : null}
      <EuiToolTip content={view} disableScreenReaderOutput>
        <RowAction
          onAct={() => open({ kind, id })}
          aria-label={view}
          data-test-subj={`${testSubject}View-${id}`}
        >
          <EuiIcon type="eye" size="s" color="subdued" aria-hidden />
        </RowAction>
      </EuiToolTip>
    </span>
  );
};
