/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { EuiCode } from '@elastic/eui';
import { CHEAT_SHEET_KEYS } from '../../constants';
import { DemoPanel } from '../../blocks/demo_panel';
import { formatKeys } from '../../utils/format_keys';
import { ScopesExplorer } from './scopes_explorer';

export const ScopesPage = () => (
  <DemoPanel
    title="Understanding scopes"
    data-test-subj="hotkeysExamplesScopes"
    description={
      <>
        <p>
          Every hotkey has a <EuiCode>scope</EuiCode>, which decides <strong>when</strong> it is
          active: <EuiCode>global</EuiCode>, <EuiCode>app</EuiCode> or <EuiCode>context</EuiCode>{' '}
          (the default). A fourth idea, <EuiCode>target</EuiCode>, says <strong>where</strong> a
          hotkey listens.
        </p>
        <p>
          The explainer below shows scoped hotkeys at work. Each boundary in the picture is a scope,
          and selecting it makes it the focused window. A hotkey registered in a scope becomes
          active, and appears in the cheat sheet, only while that scope is part of the focused
          window. Open the cheat sheet with <EuiCode>{formatKeys(CHEAT_SHEET_KEYS)}</EuiCode> to
          watch the registrations change.
        </p>
      </>
    }
  >
    <ScopesExplorer />
  </DemoPanel>
);
