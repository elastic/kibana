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
import type { OwnershipRecordKind } from './use_confirm_ownership_record';

/** Closes a combo box list: it closes when its input loses focus. */
export const closeComboList = () => {
  (document.activeElement as HTMLElement | null)?.blur?.();
};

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
 * View opens the team's or service's flyout without selecting the option. Confirm lives on the
 * list and flyout, not in filter / combo dropdowns.
 */
export const OptionActions = ({
  kind,
  id,
  testSubject,
  onView,
}: {
  kind: OwnershipRecordKind;
  id: string;
  name: string;
  /** Kept for callers; Confirm is no longer offered in dropdowns. */
  suggested?: boolean;
  testSubject: string;
  /** Called as the flyout opens, so the list the option sits in can close. */
  onView?: () => void;
}) => {
  const open = useOpenObjectInPlace();
  const view =
    kind === 'team'
      ? i18n.translate('xpack.nightshift.optionActions.viewTeam', { defaultMessage: 'View team' })
      : i18n.translate('xpack.nightshift.optionActions.viewService', {
          defaultMessage: 'View service',
        });
  return (
    <EuiToolTip content={view} disableScreenReaderOutput>
      <RowAction
        onAct={() => {
          onView?.();
          open({ kind, id });
        }}
        aria-label={view}
        data-test-subj={`${testSubject}View-${id}`}
      >
        <EuiIcon type="eye" size="s" color="subdued" aria-hidden />
      </RowAction>
    </EuiToolTip>
  );
};
