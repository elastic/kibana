/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useState } from 'react';
import { EuiCode, EuiFlexGroup, EuiFlexItem, EuiSwitch } from '@elastic/eui';
import { DemoPanel } from '../blocks/demo_panel';
import { formatKeys } from '../utils/format_keys';
import { FiredLog, useFiredLog } from '../blocks/fired_log';
import { useHotkey } from '../hooks/use_hotkey';

const KEYS = 'Mod+S';

export const GatingPanel = () => {
  const [canEdit, setCanEdit] = useState(true);
  const { entries, log } = useFiredLog();

  useHotkey({
    id: 'hotkeysExamples:save',
    keys: KEYS,
    label: 'Save',
    description: canEdit ? 'Saves the changes' : 'Saving is not allowed: the user cannot edit',
    group: 'Gating',
    // Follows the capability, through `handle.update` and without registering again.
    enabled: canEdit,
    // Keeps the browser's own "save page" dialog away even while the hotkey is disabled.
    preventDefault: 'always',
    handler: () => log('Saved'),
  });

  return (
    <DemoPanel
      title="Following a capability"
      data-test-subj="hotkeysExamplesGating"
      description={
        <>
          <p>
            Press <EuiCode>{formatKeys(KEYS)}</EuiCode> and the example saves. Switch editing off
            and the hotkey is disabled: it does nothing, and the registry marks it as disabled. The
            example passes <EuiCode>enabled</EuiCode> to <EuiCode>handle.update</EuiCode> when the
            capability changes, so the hotkey is not registered again.
          </p>
          <p>
            The hotkey is registered with <EuiCode>preventDefault: &apos;always&apos;</EuiCode>, so
            the browser&apos;s save dialog stays closed either way.
          </p>
        </>
      }
    >
      <EuiFlexGroup direction="column" gutterSize="m">
        <EuiFlexItem>
          <EuiSwitch
            label="The user can edit"
            checked={canEdit}
            onChange={(event) => setCanEdit(event.target.checked)}
            data-test-subj="hotkeysExamplesCanEditSwitch"
          />
        </EuiFlexItem>
        <EuiFlexItem>
          <FiredLog entries={entries} />
        </EuiFlexItem>
      </EuiFlexGroup>
    </DemoPanel>
  );
};
