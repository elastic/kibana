/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import useObservable from 'react-use/lib/useObservable';
import {
  EuiBadge,
  EuiBasicTable,
  EuiCode,
  EuiToolTip,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import type { HotkeyRegistration } from '@kbn/core-hotkeys-browser';
import { formatKeys } from '../utils/format_keys';
import { useHotkeys } from '../hooks/use_hotkey';

const Flags = ({ registration }: { registration: HotkeyRegistration }) => (
  <>
    {!registration.enabled && <EuiBadge color="hollow">Disabled</EuiBadge>}
    {registration.kind === 'native' && registration.characterKey && (
      <EuiToolTip content="A character-key shortcut on the whole page. WCAG 2.1.4 requires that users can turn it off or remap it.">
        <EuiBadge color="warning" tabIndex={0}>
          Character key
        </EuiBadge>
      </EuiToolTip>
    )}
    {registration.kind === 'native' && !registration.editable && (
      <EuiBadge color="hollow">Fixed</EuiBadge>
    )}
    {registration.kind === 'native' && registration.keys !== registration.defaultKeys && (
      <EuiBadge color="primary">Remapped</EuiBadge>
    )}
    {registration.kind === '3p' && <EuiBadge color="accent">Third party</EuiBadge>}
  </>
);

const columns: Array<EuiBasicTableColumn<HotkeyRegistration>> = [
  { field: 'label', name: 'Label' },
  {
    field: 'keys',
    name: 'Keys',
    render: (_: unknown, registration) => <EuiCode>{formatKeys(registration.keys)}</EuiCode>,
  },
  {
    field: 'scope',
    name: 'Scope',
    render: (scope: HotkeyRegistration['scope']) => <EuiBadge color="hollow">{scope}</EuiBadge>,
  },
  { field: 'group', name: 'Group' },
  { field: 'id', name: 'Id' },
  {
    name: 'Flags',
    render: (registration: HotkeyRegistration) => <Flags registration={registration} />,
  },
];

export const RegistryPanel = () => {
  const hotkeys = useHotkeys();
  // `getRegistrations$` emits the current value on subscribe, and again whenever something that a
  // discovery UI would show changes. It does not emit when a hotkey merely fires.
  const registrations = useObservable(hotkeys.getRegistrations$(), []);

  return (
    <EuiBasicTable
      tableCaption="Registered hotkeys"
      items={[...registrations]}
      columns={columns}
      rowProps={(registration) => ({ 'data-test-subj': `hotkeyRow-${registration.id}` })}
    />
  );
};
