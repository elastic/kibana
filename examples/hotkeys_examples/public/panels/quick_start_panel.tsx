/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useState } from 'react';
import {  EuiCode, EuiFlexGroup, EuiFlexItem, EuiSpacer, EuiText } from '@elastic/eui';
import { CodeExample } from '../blocks/code_example';
import { DemoPanel } from '../blocks/demo_panel';
import {  useFiredLog } from '../blocks/fired_log';
import { useHotkey } from '../hooks/use_hotkey';

const KEYS = 'Mod+Shift+H';

const API_CODE = `const handle = core.hotkeys.register({
  id: 'myPlugin:increment',
  keys: 'Mod+Shift+H',
  label: 'Increment the counter',
  handler: increment,
});

handle.update({ handler: nextIncrement }); // swap the handler, or change enabled, label, keys
handle.unregister(); // safe to call more than once`;

const REACT_CODE = `// useHotkey, in this example's use_hotkey.ts, wraps the same calls: it registers
// in an effect, unregisters in the cleanup, and passes a new handler to handle.update.
useHotkey({
  id: 'myPlugin:increment',
  keys: 'Mod+Shift+H',
  label: 'Increment the counter',
  handler: () => setCount(count + 1),
});`;

export const QuickStartPanel = () => {
  const [count, setCount] = useState(0);
  const { entries, log } = useFiredLog();

  const increment = () => {
    // Reads `count` directly. This is only correct because `useHotkey` hands every new handler to
    // `HotkeyHandle.update`, so the hotkey never runs an old closure.
    setCount(count + 1);
    log(`Count is now ${count + 1}`);
  };

  useHotkey({
    id: 'hotkeysExamples:increment',
    keys: KEYS,
    label: 'Increment the counter',
    description: 'Shows that a handler can use the latest state',
    group: 'Quick start',
    handler: increment,
  });

  return (
    <DemoPanel
      title="Quick start"
      data-test-subj="hotkeysExamplesQuickStart"
      description={
        <p>
          The hotkeys service lets you register keyboard shortcuts with{' '}
          <EuiCode>core.hotkeys</EuiCode> and follows the{' '}
          <a
            href="https://www.w3.org/WAI/WCAG21/Understanding/keyboard-accessible.html"
            target="_blank"
            rel="noopener noreferrer"
          >
            WCAG 2.1.4
          </a>{' '}
          accessibility guideline. Every hotkey is registered with a <EuiCode>scope</EuiCode>, which
          decides when the hotkey becomes active within the Kibana context. The Scopes page explains
          this concept in more detail.
        </p>
      }
    >
      <EuiFlexGroup gutterSize="m" direction="column">
        <EuiFlexItem>
          <EuiText size="s">
            <h4>The API</h4>
          </EuiText>
          <EuiSpacer size="s" />
          <CodeExample language="ts" code={API_CODE} data-test-subj="hotkeysExamplesApiCode" />
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiText size="s">
            <h4>In a React component</h4>
          </EuiText>
          <EuiSpacer size="s" />
          <CodeExample code={REACT_CODE} data-test-subj="hotkeysExamplesReactCode" />
        </EuiFlexItem>
      </EuiFlexGroup>
    </DemoPanel>
  );
};
