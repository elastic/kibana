/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryHistory, type MemoryHistory } from 'history';
import { Router } from '@kbn/shared-ux-router';
import { EuiProvider, getFlyoutManagerStore } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { OwnershipFlyouts } from './ownership_flyouts';
import { ObjectFlyoutStack, objectEntry, useObjectFlyoutStack } from './flyout_stack';
import { ObjectFlyoutLayout } from './object_flyout';

/**
 * EUI's test build draws a flyout as a plain dialog and ignores its session props, so a stand-in
 * records the props each flyout is given (the session, the history key, its size) and joins the
 * real flyout manager, which is what Back reads.
 */
const mockCopy = jest.fn().mockReturnValue(true);
const mockFlyoutProps = new Map<string, Record<string, any>>();
jest.mock('@elastic/eui', () => {
  const actual = jest.requireActual('@elastic/eui');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const ReactModule = require('react');
  const Recording = ReactModule.forwardRef((props: Record<string, any>, _ref: unknown) => {
    mockFlyoutProps.set(props.id, props);
    ReactModule.useLayoutEffect(() => {
      const store = actual.getFlyoutManagerStore();
      store.addFlyout(
        props.id,
        props.flyoutMenuProps?.title ?? props.id,
        'main',
        'm',
        props.historyKey
      );
      return () => {
        if (
          store
            .getState()
            .flyouts.some((flyout: { flyoutId: string }) => flyout.flyoutId === props.id)
        ) {
          store.closeAllFlyouts();
        }
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return ReactModule.createElement(
      'div',
      { 'data-test-subj': props['data-test-subj'], 'data-flyout-id': props.id },
      ReactModule.createElement('button', {
        'data-test-subj': `close-${props.id}`,
        // EUI's close button ends the whole history group, then reports it.
        onClick: () => {
          actual.getFlyoutManagerStore().closeAllFlyouts();
          props.onClose(new MouseEvent('click'));
        },
      }),
      props.children
    );
  });
  return {
    ...actual,
    EuiFlyout: Recording,
    copyToClipboard: (text: string) => mockCopy(text),
  };
});

jest.mock('./team_flyout', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { useOpenObject } = require('./object_navigation');
  const Team = ({ id }: { id: string }) => {
    const open = useOpenObject();
    return (
      <div data-test-subj={`team-${id}`}>
        <button
          data-test-subj={`open-service-from-${id}`}
          onClick={() => open({ kind: 'service', id: 'checkout-api' })}
        />
      </div>
    );
  };
  return { TeamFlyout: Team };
});
jest.mock('./service_flyout', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { useOpenObject } = require('./object_navigation');
  const Service = ({ id }: { id: string }) => {
    const open = useOpenObject();
    return (
      <div data-test-subj={`service-${id}`}>
        <button
          data-test-subj={`open-team-from-${id}`}
          onClick={() => open({ kind: 'team', id: 'checkout' })}
        />
      </div>
    );
  };
  return { ServiceFlyout: Service };
});
jest.mock('./suggestion_flyout', () => ({
  SuggestionFlyout: ({ suggestionKey }: { suggestionKey: string }) => (
    <div data-test-subj={`suggestion-${suggestionKey}`} />
  ),
}));
jest.mock('../knowledge/wiki/entry_flyout', () => ({
  EntryFlyout: ({ node }: { node?: { id: string } }) => (
    <div data-test-subj={`entry-${node?.id}`} />
  ),
}));
jest.mock('./entry_graph', () => ({
  useEntryGraph: () => ({ byId: new Map() }),
}));
jest.mock('../../data/ownership/use_ownership_api', () => ({
  useOwnershipTeams: () => ({ data: { teams: [{ slug: 'checkout', name: 'Checkout' }] } }),
}));
const mockNavigateToUrl = jest.fn();
jest.mock('../../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: {
      application: {
        getUrlForApp: (app: string, { path }: { path: string }) => `/app/${app}${path}`,
        navigateToUrl: mockNavigateToUrl,
      },
    },
  }),
}));

const renderFlyouts = (path: string, allowTeamMain = true) => {
  const history: MemoryHistory = createMemoryHistory({ initialEntries: [path] });
  render(
    <EuiProvider>
      <I18nProvider>
        <Router history={history}>
          <OwnershipFlyouts allowTeamMain={allowTeamMain} />
        </Router>
      </I18nProvider>
    </EuiProvider>
  );
  return history;
};

const params = (history: MemoryHistory) => new URLSearchParams(history.location.search);
const flyoutOf = (testSubject: string) =>
  mockFlyoutProps.get(
    screen.getByTestId(testSubject).getAttribute('data-flyout-id') as string
  ) as Record<string, any>;

beforeEach(() => {
  mockFlyoutProps.clear();
  mockNavigateToUrl.mockClear();
  getFlyoutManagerStore().closeAllFlyouts();
});

describe('object flyouts on EUI sessions', () => {
  it('the first object is the main flyout: a session that starts a history group, push, resizable', () => {
    renderFlyouts('/teams?team=checkout');
    const main = flyoutOf('nightshiftTeamFlyout');
    expect(main.session).toBe('start');
    expect(typeof main.historyKey).toBe('symbol');
    expect(main.type).toBe('push');
    expect(main.pushMinBreakpoint).toBe('xl');
    expect(main.resizable).toBe(true);
    expect(main.size).toBe('m');
    expect(main.ownFocus).toBe(false);
    expect(main.flyoutMenuProps.title).toBe('Checkout');
  });

  it('an object opened inside it is a child flyout in the same history group, not resizable', async () => {
    const history = renderFlyouts('/teams?team=checkout');
    const main = flyoutOf('nightshiftTeamFlyout');
    fireEvent.click(screen.getByTestId('open-service-from-checkout'));
    await waitFor(() => expect(screen.getByTestId('nightshiftServiceFlyout')).toBeInTheDocument());
    const child = flyoutOf('nightshiftServiceFlyout');
    expect(child.session).toBe('start');
    expect(child.historyKey).toBe(main.historyKey);
    expect(child.size).toBe('m');
    expect(child.minWidth).toBe(660);
    expect(child.ownFocus).toBe(false);
    expect(child.resizable).toBeUndefined();
    // The main is still open under it; the URL names the top-most object.
    expect(screen.getByTestId('nightshiftTeamFlyout')).toBeInTheDocument();
    expect(params(history).get('service')).toBe('checkout-api');
    expect(params(history).get('team')).toBeNull();
    expect(params(history).get('from')).toBeNull();
    // EUI draws Back; there is nothing of ours in the DOM.
    expect(document.querySelector('[data-test-subj*="Back"]')).toBeNull();
    expect(document.body.textContent).not.toMatch(/Back to/);
  });

  it("EUI's Back closes the child and puts the URL back on the previous object", async () => {
    const history = renderFlyouts('/teams?team=checkout');
    fireEvent.click(screen.getByTestId('open-service-from-checkout'));
    await waitFor(() => expect(screen.getByTestId('nightshiftServiceFlyout')).toBeInTheDocument());
    const child = flyoutOf('nightshiftServiceFlyout');
    // What EUI does for Back: it removes the child from its history, then calls its `onClose`.
    act(() => {
      getFlyoutManagerStore().goBack();
      child.onClose(new MouseEvent('navigation'));
    });
    expect(params(history).get('team')).toBe('checkout');
    expect(params(history).get('service')).toBeNull();
    await waitFor(() =>
      expect(screen.queryByTestId('nightshiftServiceFlyout')).not.toBeInTheDocument()
    );
    expect(screen.getByTestId('nightshiftTeamFlyout')).toBeInTheDocument();
    // The group stays: the main is still registered with EUI.
    expect(getFlyoutManagerStore().getState().sessions).toHaveLength(1);
  });

  it('closing the main (or the top one) closes the group and clears every param', async () => {
    const history = renderFlyouts(
      '/teams?team=checkout&child=service:payments-api&focus=suggestions'
    );
    await waitFor(() => expect(screen.getByTestId('nightshiftServiceFlyout')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId(`close-${flyoutOf('nightshiftServiceFlyout').id}`));
    expect(params(history).get('team')).toBeNull();
    expect(params(history).get('child')).toBeNull();
    expect(params(history).get('service')).toBeNull();
    expect(params(history).get('focus')).toBeNull();
    await waitFor(() =>
      expect(screen.queryByTestId('nightshiftTeamFlyout')).not.toBeInTheDocument()
    );
  });

  it('old links still open: child= stacks on the main, from= sits under it', async () => {
    renderFlyouts('/teams?team=checkout&child=service:payments-api');
    await waitFor(() => expect(screen.getByTestId('nightshiftServiceFlyout')).toBeInTheDocument());
    expect(flyoutOf('nightshiftServiceFlyout').historyKey).toBe(
      flyoutOf('nightshiftTeamFlyout').historyKey
    );
  });

  it('old from= links open the object with the one it came from under it', async () => {
    const history = renderFlyouts('/teams?service=payments-api&from=team:checkout');
    await waitFor(() => expect(screen.getByTestId('nightshiftTeamFlyout')).toBeInTheDocument());
    expect(screen.getByTestId('nightshiftServiceFlyout')).toBeInTheDocument();
    expect(flyoutOf('nightshiftServiceFlyout').historyKey).toBe(
      flyoutOf('nightshiftTeamFlyout').historyKey
    );
    expect(params(history).get('service')).toBe('payments-api');
  });

  it('?service= and ?team= name the top-most object so it can be linked', () => {
    renderFlyouts('/services?service=payments-api', false);
    expect(screen.getByTestId('service-payments-api')).toBeInTheDocument();
  });

  it('a row of the list (a changed URL) starts a new group', async () => {
    const history = renderFlyouts('/teams?team=checkout');
    const first = flyoutOf('nightshiftTeamFlyout').historyKey;
    fireEvent.click(screen.getByTestId('open-service-from-checkout'));
    await waitFor(() => expect(screen.getByTestId('nightshiftServiceFlyout')).toBeInTheDocument());
    act(() => history.push('/teams?team=other'));
    await waitFor(() =>
      expect(screen.queryByTestId('nightshiftServiceFlyout')).not.toBeInTheDocument()
    );
    expect(screen.getByTestId('team-other')).toBeInTheDocument();
    expect(flyoutOf('nightshiftTeamFlyout').historyKey).not.toBe(first);
  });

  it('on the Services list a team opens on the Teams list instead, as `team` is a filter there', () => {
    renderFlyouts('/services?service=payments-api', false);
    fireEvent.click(screen.getByTestId('open-team-from-payments-api'));
    expect(mockNavigateToUrl).toHaveBeenCalledWith('/app/nightshift/teams?team=checkout');
  });
});

describe('the menu bar of an object flyout', () => {
  const MenuHost = ({ name, onEdit }: { name: string; onEdit: () => void }) => {
    const stack = useObjectFlyoutStack({
      urlEntries: [objectEntry({ kind: 'team', id: 'checkout' })],
    });
    return (
      <ObjectFlyoutStack
        stack={stack}
        titleOf={() => 'Checkout'}
        renderEntry={(_entry, { onClose }) => (
          <ObjectFlyoutLayout
            onClose={onClose}
            testSubject="menuTest"
            typeLabel="Team"
            name={name}
            menuActions={[
              {
                key: 'edit',
                label: 'Edit',
                iconType: 'pencil',
                onClick: onEdit,
                testSubject: 'menuTestEdit',
              },
            ]}
          >
            body
          </ObjectFlyoutLayout>
        )}
      />
    );
  };
  const renderHost = (name: string, onEdit: () => void) => (
    <EuiProvider>
      <I18nProvider>
        <MenuHost name={name} onEdit={onEdit} />
      </I18nProvider>
    </EuiProvider>
  );

  it("puts the content's actions, then Copy link, beside the close button; none in the header", () => {
    const onEdit = jest.fn();
    const { rerender } = render(renderHost('Checkout', onEdit));
    const menu = () => flyoutOf('nightshiftTeamFlyout').flyoutMenuProps;
    expect(menu().trailingActions.map((action: any) => action['aria-label'])).toEqual([
      'Edit',
      'Copy link',
    ]);
    expect(menu().trailingActions[0].toolTipContent).toBe('Edit');
    expect(menu().trailingActions[1].iconType).toBe('link');
    act(() => menu().trailingActions[0].onClick());
    expect(onEdit).toHaveBeenCalled();
    expect(screen.queryByTestId('menuTestEdit')).not.toBeInTheDocument();
    // The menu title is the one it opened with, however the name changes after.
    rerender(renderHost('Checkout team (renamed)', onEdit));
    expect(menu().title).toBe('Checkout');
    expect(screen.getByTestId('menuTestName')).toHaveTextContent('Checkout team (renamed)');
  });

  it('keeps Copy link from the first render, so the menu bar does not appear late', () => {
    renderFlyouts('/teams?team=checkout');
    expect(
      flyoutOf('nightshiftTeamFlyout').flyoutMenuProps.trailingActions.map(
        (action: any) => action['data-test-subj']
      )
    ).toEqual(['nightshiftObjectFlyoutCopyLink']);
  });

  it("copies the entry's own page, from the app's own URL, not the address of the page it is on", () => {
    renderFlyouts('/teams?team=checkout');
    const menu = flyoutOf('nightshiftTeamFlyout').flyoutMenuProps;
    const copy = menu.trailingActions.find(
      (action: any) => action['data-test-subj'] === 'nightshiftObjectFlyoutCopyLink'
    );
    act(() => copy.onClick());
    expect(mockCopy).toHaveBeenCalledWith(
      `${window.location.origin}/app/nightshift/teams?team=checkout`
    );
  });
});
