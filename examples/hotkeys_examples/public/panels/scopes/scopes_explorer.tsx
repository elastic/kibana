/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useState } from 'react';
import {
  EuiCode,
  EuiDescriptionList,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSpacer,
  EuiSwitch,
  EuiText,
} from '@elastic/eui';
import { CodeExample } from '../../blocks/code_example';
import { FiredLog, useFiredLog } from '../../blocks/fired_log';
import { LayerHitAreas } from './layer_hit_areas';
import { ListHotkeys, NotesHotkeys } from './scope_hotkeys';
import { LIST_ITEMS, describeActiveScopes, getScope } from './scopes_data';
import { ScopesIllustration } from './scopes_illustration';
import { useScopesExplorer } from './use_scopes_explorer';

/**
 * A live picture of the scopes. Select a box (click it, or Tab to it and press Enter) to see where
 * its hotkeys live, when they can fire, and the code that registers them. Opening the notes flyout
 * mounts the components that register real hotkeys, so `Escape` and `J` / `K` work.
 *
 * This component only wires the pieces together: the state is `useScopesExplorer`, the drawing is
 * `ScopesIllustration`, the focus is `LayerHitAreas` and the hotkeys are in `scope_hotkeys.tsx`.
 */
export const ScopesExplorer = () => {
  const { selected, notesOpen, activeItem, pageWide, select, closeNotes, move, setPageWide } =
    useScopesExplorer();
  const { entries, log } = useFiredLog();
  const [listElement, setListElement] = useState<HTMLDivElement | null>(null);
  const info = getScope(selected);
  const { alsoActive, sameKeys } = describeActiveScopes(selected);

  // `null` until the list has mounted, which registers nothing. `undefined` listens on the page.
  const target = pageWide ? undefined : listElement;

  return (
    <div data-test-subj="hotkeysExamplesScopesExplorer">
      <EuiText size="s" color="subdued">
        <p>
          Tab to a box and press <EuiCode>Enter</EuiCode>, or click it. Select the notes flyout to
          open it, then try <EuiCode>Escape</EuiCode>, or select the list and try{' '}
          <EuiCode>J</EuiCode> and <EuiCode>K</EuiCode>.
        </p>
      </EuiText>
      <EuiSpacer size="m" />

      <div style={{ position: 'relative', width: '760px', margin: '0 auto' }}>
        <ScopesIllustration selected={selected} notesOpen={notesOpen} activeItem={activeItem} />
        <LayerHitAreas
          selected={selected}
          notesOpen={notesOpen}
          onSelect={select}
          onListElement={setListElement}
        />
      </div>
      <EuiSpacer size="s" />
      <EuiText size="xs" color="subdued" data-test-subj="hotkeysExamplesScopesLegend">
        <p>
          A coloured box is active: the one you selected, and every box around it. The thick outline
          is where focus is. A grey box is not active.
        </p>
      </EuiText>

      {notesOpen && (
        <>
          <NotesHotkeys
            onClose={() => {
              log('Escape: notes closed, focus is back in the app');
              closeNotes();
            }}
          />
          <ListHotkeys
            target={target}
            onMove={(key, delta) => log(`${key}: ${LIST_ITEMS[move(delta)]} is selected`)}
          />
        </>
      )}

      <EuiSpacer size="m" />
      <EuiFlexGroup direction="column" gutterSize="s" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiSwitch
            label="Listen on the whole page"
            checked={pageWide}
            disabled={!notesOpen}
            onChange={(event) => setPageWide(event.target.checked)}
            data-test-subj="hotkeysExamplesPageWideSwitch"
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <div aria-live="polite" data-test-subj="hotkeysExamplesExplorerLog">
            <FiredLog entries={entries} />
          </div>
        </EuiFlexItem>
      </EuiFlexGroup>

      <EuiSpacer size="l" />
      <EuiFlexGroup
        gutterSize="l"
        alignItems="flexStart"
        data-test-subj="hotkeysExamplesScopeDetails"
        direction="column"
        wrap
      >
        <EuiFlexItem grow={1} style={{ minWidth: 280 }}>
          <EuiText size="s">
            <h3>{info.title}</h3>
          </EuiText>
          <EuiSpacer size="s" />
          <EuiDescriptionList
            compressed
            type="column"
            listItems={[
              { title: 'Try it', description: info.tryIt },
              { title: 'Register with', description: <EuiCode>{info.option}</EuiCode> },
              { title: 'Registered', description: info.registered },
              { title: 'Active', description: info.active },
              { title: 'Also active', description: alsoActive },
              ...(sameKeys ? [{ title: 'Same keys', description: sameKeys }] : []),
              { title: 'Unregistered', description: info.unregistered },
            ]}
          />
        </EuiFlexItem>
        <EuiFlexItem grow={2} style={{ minWidth: 320 }}>
          <CodeExample code={info.code} data-test-subj="hotkeysExamplesScopeCode" />
        </EuiFlexItem>
      </EuiFlexGroup>
    </div>
  );
};
