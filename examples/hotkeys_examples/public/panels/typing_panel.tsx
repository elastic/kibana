/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useState } from 'react';
import { EuiCode, EuiFlexGroup, EuiFlexItem, EuiTextArea } from '@elastic/eui';
import { DemoPanel } from '../blocks/demo_panel';
import { formatKeys } from '../utils/format_keys';
import { FiredLog, useFiredLog } from '../blocks/fired_log';
import { useHotkey } from '../hooks/use_hotkey';

const SHIFT_H = 'Shift+H';
const CLEAR = 'Escape';
const IGNORED = 'Mod+Shift+I';

export const TypingPanel = () => {
  const [text, setText] = useState('');
  const { entries, log } = useFiredLog();

  useHotkey({
    id: 'hotkeysExamples:typingShowHelp',
    keys: SHIFT_H,
    label: 'Show help',
    group: 'Typing',
    handler: () => log(`${formatKeys(SHIFT_H)} fired`),
  });

  useHotkey({
    id: 'hotkeysExamples:typingClear',
    keys: CLEAR,
    label: 'Clear the field',
    group: 'Typing',
    handler: () => {
      setText('');
      log(`${formatKeys(CLEAR)} fired, field cleared`);
    },
  });

  useHotkey({
    id: 'hotkeysExamples:typingIgnored',
    keys: IGNORED,
    label: 'Never while typing',
    group: 'Typing',
    ignoreInputs: true,
    handler: () => log(`${formatKeys(IGNORED)} fired`),
  });

  return (
    <DemoPanel
      title="Typing in a text field"
      data-test-subj="hotkeysExamplesTyping"
      description={
        <>
          <p>
            By default a registered hotkey does not fire while the user types: if this were the case
            it would interfere to provide input when necessary. It should however be noted that
            chords that comprise of <EuiCode>Mod</EuiCode>, <EuiCode>Escape</EuiCode> and function
            keys since they type nothing, can still fire.
          </p>
          <p>On this page the following hotkeys are registered:</p>
          <ul>
            <li>
              <EuiCode>{formatKeys(SHIFT_H)}</EuiCode>: the default. Fires outside the field only,
              this same combination behaves as expected when typing in a text field.
            </li>
            <li>
              <EuiCode>{formatKeys(CLEAR)}</EuiCode>: the default. Fires inside the field too
              serving as a clear field value mechanism.
            </li>
            <li>
              <EuiCode>{formatKeys(IGNORED)}</EuiCode>: registered with{' '}
              <EuiCode>ignoreInputs: true</EuiCode>, so it never fires while the user types, even
              though it is a chord.
            </li>
          </ul>
        </>
      }
    >
      <EuiFlexGroup gutterSize="m" direction="column">
        <EuiFlexItem>
          <EuiTextArea
            fullWidth
            placeholder="Type here"
            value={text}
            onChange={(event) => setText(event.target.value)}
            aria-label="Text area"
            data-test-subj="hotkeysExamplesTypingArea"
          />
        </EuiFlexItem>
        <EuiFlexItem>
          <FiredLog entries={entries} />
        </EuiFlexItem>
      </EuiFlexGroup>
    </DemoPanel>
  );
};
