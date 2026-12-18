/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { createMemoryHistory } from 'history';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import type { HotkeyHandle, NativeHotkeyDefinition } from '@kbn/core-hotkeys-browser';
import { hotkeysServiceMock } from '@kbn/core-hotkeys-browser-mocks';
import { App } from './app';

// The app only needs routing from the history it is mounted with.
const memoryHistory = (path: string) =>
  Object.assign(createMemoryHistory({ initialEntries: [path] }), { createSubHistory: jest.fn() });

describe('Hotkeys examples app', () => {
  let hotkeys: ReturnType<typeof hotkeysServiceMock.createStartContract>;

  const renderAt = (path: string) =>
    render(
      <App
        hotkeys={hotkeys}
        http={httpServiceMock.createStartContract()}
        history={memoryHistory(path)}
      />
    );

  /** The most recent registration with this id, and the handle it returned. */
  const latest = (id: string) => {
    const calls = hotkeys.register.mock.calls;
    const index = calls.map(([definition]) => definition.id).lastIndexOf(id);
    return index === -1
      ? undefined
      : {
          definition: calls[index][0] as NativeHotkeyDefinition,
          handle: hotkeys.register.mock.results[index].value as jest.Mocked<HotkeyHandle>,
        };
  };

  const registrationsOf = (id: string) =>
    hotkeys.register.mock.calls.filter(([definition]) => definition.id === id);

  /** The most recent handler for this id: the registered one, or one passed to `update`. */
  const latestHandler = (id: string): ((event: KeyboardEvent) => void) => {
    const registered = latest(id)!;
    const updates = registered.handle.update.mock.calls
      .map(([update]) => update.handler)
      .filter(Boolean);
    return updates[updates.length - 1] ?? registered.definition.handler;
  };

  const press = (id: string) => act(() => latestHandler(id)(new KeyboardEvent('keydown')));

  beforeEach(() => {
    hotkeys = hotkeysServiceMock.createStartContract();
  });

  describe('quick start page', () => {
    beforeEach(() => {
      renderAt('/');
    });

    it('keeps the handler fresh through `update`, so it sees the latest state', () => {
      press('hotkeysExamples:increment');
      press('hotkeysExamples:increment');

      expect(screen.getByTestId('hotkeysExamplesCount')).toHaveTextContent('Count: 2');
      expect(registrationsOf('hotkeysExamples:increment')).toHaveLength(1);
    });

    it('shows code for the API and for React', () => {
      expect(screen.getByTestId('hotkeysExamplesApiCode')).toHaveTextContent('handle.update');
      expect(screen.getByTestId('hotkeysExamplesReactCode')).toHaveTextContent('useHotkey');
    });
  });

  describe('scopes page', () => {
    const layer = (id: string) => screen.getByTestId(`hotkeysExamplesLayer-${id}`);
    const log = () => screen.getByTestId('hotkeysExamplesExplorerLog');

    beforeEach(() => {
      renderAt('/scopes');
    });

    it('registers nothing for the notes until the flyout is open', () => {
      expect(latest('hotkeysExamples:closeNotes')).toBeUndefined();
      expect(latest('hotkeysExamples:selectNext')).toBeUndefined();
      expect(screen.queryByTestId('hotkeysExamplesLayer-focus')).not.toBeInTheDocument();
    });

    it('registers Escape as a context hotkey and J and K on the list when the notes open', () => {
      fireEvent.click(layer('context'));

      expect(latest('hotkeysExamples:closeNotes')?.definition).toEqual(
        expect.objectContaining({ keys: 'Escape', scope: 'context' })
      );
      expect(latest('hotkeysExamples:selectNext')?.definition).toEqual(
        expect.objectContaining({ keys: 'J', target: layer('focus') })
      );
      expect(latest('hotkeysExamples:selectPrevious')?.definition).toEqual(
        expect.objectContaining({ keys: 'K', target: layer('focus') })
      );
    });

    it('closes the notes with Escape, and puts the focus back on the app', () => {
      fireEvent.click(layer('context'));
      const handles = ['closeNotes', 'selectNext', 'selectPrevious'].map(
        (name) => latest(`hotkeysExamples:${name}`)!.handle
      );

      press('hotkeysExamples:closeNotes');

      expect(layer('app')).toHaveFocus();
      expect(layer('app')).toHaveAttribute('aria-pressed', 'true');
      expect(screen.queryByTestId('hotkeysExamplesLayer-focus')).not.toBeInTheDocument();
      handles.forEach((handle) => expect(handle.unregister).toHaveBeenCalled());
      expect(log()).toHaveTextContent('Escape: notes closed');
    });

    it('moves the selection with J and K, and stops at either end', () => {
      fireEvent.click(layer('context'));
      fireEvent.click(layer('focus'));

      press('hotkeysExamples:selectNext');
      expect(log()).toHaveTextContent('J: Bravo is selected');

      press('hotkeysExamples:selectPrevious');
      press('hotkeysExamples:selectPrevious');
      expect(log()).toHaveTextContent('K: Alpha is selected');
    });

    it('binds J and K to the page when asked to listen on the whole page', () => {
      fireEvent.click(layer('context'));
      expect(screen.getByTestId('hotkeysExamplesPageWideSwitch')).toBeEnabled();

      fireEvent.click(screen.getByTestId('hotkeysExamplesPageWideSwitch'));

      expect(latest('hotkeysExamples:selectNext')?.definition.target).toBeUndefined();
    });

    it('is a row of Tab stops, and focus alone does not open the notes', async () => {
      const user = userEvent.setup();
      layer('global').focus();

      await user.tab();
      expect(layer('app')).toHaveFocus();
      await user.tab();
      expect(layer('context')).toHaveFocus();
      expect(layer('context')).toHaveAttribute('aria-pressed', 'false');
      expect(screen.queryByTestId('hotkeysExamplesLayer-focus')).not.toBeInTheDocument();

      await user.keyboard('{Enter}');
      expect(layer('context')).toHaveAttribute('aria-pressed', 'true');

      await user.tab();
      expect(layer('focus')).toHaveFocus();
    });

    it('shows the selected layer and every layer around it as active', () => {
      /** The ids of the layers that are drawn as active, outermost first. */
      const activeLayers = () =>
        ['global', 'app', 'context', 'focus'].filter(
          (id) =>
            screen.queryByTestId(`hotkeysExamplesScopeLayer-${id}`)?.getAttribute('data-active') ===
            'true'
        );
      const details = () => screen.getByTestId('hotkeysExamplesScopeDetails');

      expect(activeLayers()).toEqual(['global']);

      fireEvent.click(layer('app'));
      expect(activeLayers()).toEqual(['global', 'app']);
      expect(details()).toHaveTextContent('Global hotkeys stay active');

      // Going deeper keeps the outer scopes active.
      fireEvent.click(layer('context'));
      expect(activeLayers()).toEqual(['global', 'app', 'context']);
      expect(details()).toHaveTextContent('Global and App hotkeys stay active');

      fireEvent.click(layer('focus'));
      expect(activeLayers()).toEqual(['global', 'app', 'context', 'focus']);

      // Going back out switches the inner ones off.
      fireEvent.click(layer('global'));
      expect(activeLayers()).toEqual(['global']);
      expect(details()).toHaveTextContent('outermost scope');
    });

    it('shows the code for the selected layer', () => {
      const code = () => screen.getByTestId('hotkeysExamplesScopeCode');
      expect(code()).toHaveTextContent("scope: 'global'");

      fireEvent.click(layer('app'));
      expect(code()).toHaveTextContent("forApp('discover')");

      fireEvent.click(layer('context'));
      expect(code()).toHaveTextContent("scope: 'context'");

      fireEvent.click(layer('focus'));
      expect(code()).toHaveTextContent('target: list');
      expect(screen.getByTestId('hotkeysExamplesScopeDetails')).toHaveTextContent(
        'Focus: only while an element has focus'
      );
    });
  });

  describe('the cheat sheet hotkey', () => {
    it('is registered once, however often the app renders, and removed when it unmounts', () => {
      const history = memoryHistory('/');
      const props = {
        hotkeys,
        http: httpServiceMock.createStartContract(),
        history,
      };
      const { rerender, unmount } = render(<App {...props} />);
      rerender(<App {...props} />);

      expect(registrationsOf('hotkeysExamples:openCheatSheet')).toHaveLength(1);
      expect(latest('hotkeysExamples:openCheatSheet')?.definition.scope).toBe('global');

      const { handle } = latest('hotkeysExamples:openCheatSheet')!;
      unmount();
      expect(handle.unregister).toHaveBeenCalled();
    });

    it('toggles the flyout that lists the registrations', () => {
      renderAt('/');
      expect(screen.queryByText('Hotkeys Registrations')).not.toBeInTheDocument();

      press('hotkeysExamples:openCheatSheet');
      expect(screen.getByText('Hotkeys Registrations')).toBeInTheDocument();

      press('hotkeysExamples:openCheatSheet');
      expect(screen.queryByText('Hotkeys Registrations')).not.toBeInTheDocument();
    });
  });

  describe('other pages', () => {
    it('registers sequences', () => {
      renderAt('/sequences');

      expect(latest('hotkeysExamples:goHome')?.definition.keys).toEqual(['G', 'H']);
      expect(latest('hotkeysExamples:selectNext')).toBeUndefined();
    });

    it('registers a hotkey that ignores inputs', () => {
      renderAt('/typing');

      expect(latest('hotkeysExamples:typingIgnored')?.definition.ignoreInputs).toBe(true);
    });

    it('disables a hotkey through `update` when the capability goes away', () => {
      renderAt('/gating');
      const { handle, definition } = latest('hotkeysExamples:save')!;
      expect(definition.preventDefault).toBe('always');

      fireEvent.click(screen.getByTestId('hotkeysExamplesCanEditSwitch'));

      expect(handle.update).toHaveBeenCalledWith(expect.objectContaining({ enabled: false }));
      expect(handle.unregister).not.toHaveBeenCalled();
    });

    it('unregisters a page hotkeys when the user leaves the page', () => {
      const history = memoryHistory('/gating');
      render(
        <App hotkeys={hotkeys} http={httpServiceMock.createStartContract()} history={history} />
      );
      const { handle } = latest('hotkeysExamples:save')!;

      act(() => history.push('/typing'));

      expect(handle.unregister).toHaveBeenCalled();
    });
  });
});
