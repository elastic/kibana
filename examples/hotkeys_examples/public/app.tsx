/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  EuiPageTemplate,
  EuiSideNav,
  EuiButton,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiText,
  EuiTitle,
  EuiCode,
  useGeneratedHtmlId,
  type EuiSideNavProps,
} from '@elastic/eui';
import type { AppMountParameters, HttpStart } from '@kbn/core/public';
import type { HotkeysStart } from '@kbn/core-hotkeys-browser';
import { Router, Routes, Route } from '@kbn/shared-ux-router';
import { CHEAT_SHEET_HOTKEY_ID, CHEAT_SHEET_KEYS } from './constants';
import { GatingPanel } from './panels/gating_panel';
import { QuickStartPanel } from './panels/quick_start_panel';
import { RegistryPanel } from './panels/registry_panel';
import { SequencesPanel } from './panels/sequences_panel';
import { TypingPanel } from './panels/typing_panel';
import { ScopesPage } from './panels/scopes/scopes_page';
import { HotkeysContext } from './hooks/use_hotkey';

export interface Props extends Pick<AppMountParameters, 'history'> {
  http: HttpStart;
  hotkeys: HotkeysStart;
}

interface ExamplePage {
  title: string;
  /** The route, relative to the app. */
  path: string;
  render: () => React.ReactNode;
}

const PLUGIN_ID = 'hotkeysExamples';

const PAGES: readonly ExamplePage[] = [
  { title: 'Quick Start', path: '/', render: () => <QuickStartPanel /> },
  {
    title: 'Scopes',
    path: '/scopes',
    render: () => <ScopesPage />,
  },
  { title: 'Sequences', path: '/sequences', render: () => <SequencesPanel /> },
  { title: 'Typing', path: '/typing', render: () => <TypingPanel /> },
  { title: 'Gating', path: '/gating', render: () => <GatingPanel /> },
];

export function App({ history, hotkeys, http }: Props) {
  const [isFlyoutVisible, setIsFlyoutVisible] = useState(false);
  const flyoutTitleId = useGeneratedHtmlId({ prefix: 'hotkeysCheatSheetTitle' });

  const sideNavLinks = useMemo<EuiSideNavProps['items']>(() => {
    const hrefFor = (path: string) =>
      http.basePath.prepend(`/app/${PLUGIN_ID}${path === '/' ? '' : path}`);

    return [
      {
        name: 'Hotkeys Service',
        id: 'hotkeys-examples',
        items: PAGES.map((page) => ({
          name: page.title,
          id: page.path,
          href: hrefFor(page.path),
        })),
      },
    ];
  }, [http]);

  // Registered in an effect, so it is registered once and unregistered when the app unmounts. This
  // component renders the context provider itself, so it cannot use `useHotkey`.
  useEffect(() => {
    const handle = hotkeys.register({
      id: CHEAT_SHEET_HOTKEY_ID,
      keys: CHEAT_SHEET_KEYS,
      label: 'Toggle cheat sheet',
      description: 'Toggle the cheat sheet',
      scope: 'global',
      group: 'Hotkeys examples',
      handler: () => setIsFlyoutVisible((visible) => !visible),
    });
    return () => handle.unregister();
  }, [hotkeys]);

  return (
    <HotkeysContext.Provider value={hotkeys}>
      <EuiPageTemplate offset={0}>
        <EuiPageTemplate.Sidebar>
          <EuiSideNav items={sideNavLinks} />
        </EuiPageTemplate.Sidebar>
        <EuiPageTemplate.Header
          iconType="keyboard"
          pageTitle="Hotkeys Service"
          description={
            <>
              The hotkeys service lets you register keyboard shortcuts. It is exposed as{' '}
              <EuiCode>core.hotkeys</EuiCode>.
            </>
          }
        />
        <EuiPageTemplate.Section>
          <Router history={history}>
            <Routes>
              {PAGES.map((page) => (
                <Route key={page.path} path={page.path} exact>
                  {page.render()}
                </Route>
              ))}
            </Routes>
          </Router>
          {isFlyoutVisible && (
            <EuiFlyout
              size="s"
              type="push"
              onClose={() => setIsFlyoutVisible(false)}
              aria-labelledby={flyoutTitleId}
              resizable
            >
              <EuiFlyoutHeader hasBorder>
                <EuiTitle size="m">
                  <h2 id={flyoutTitleId}>Hotkeys Registrations</h2>
                </EuiTitle>
                <EuiText>
                  <p>
                    This table is built from <EuiCode>hotkeys.getRegistrations$()</EuiCode>, the
                    same data a cheat sheet or a settings page would use. Move between the pages and
                    see how the list of registered hotkeys changes.
                  </p>
                </EuiText>
              </EuiFlyoutHeader>
              <EuiFlyoutBody>
                <RegistryPanel />
              </EuiFlyoutBody>
              <EuiFlyoutFooter>
                <EuiButton onClick={() => setIsFlyoutVisible(false)}>Close</EuiButton>
              </EuiFlyoutFooter>
            </EuiFlyout>
          )}
        </EuiPageTemplate.Section>
      </EuiPageTemplate>
    </HotkeysContext.Provider>
  );
}
