/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, renderHook } from '@testing-library/react';
import { Router } from '@kbn/shared-ux-router';
import { createMemoryHistory, type MemoryHistory } from 'history';
import { useConversationsUrlParams } from './conversations_url_params';

const renderUrlParams = (initialEntry = '/') => {
  const history: MemoryHistory = createMemoryHistory({ initialEntries: [initialEntry] });
  const { result } = renderHook(() => useConversationsUrlParams(), {
    wrapper: ({ children }: { children: React.ReactNode }) => (
      <Router history={history}>{children}</Router>
    ),
  });

  return { result, history };
};

describe('useConversationsUrlParams', () => {
  it('reads the selected conversation from the URL', () => {
    const { result } = renderUrlParams('/?selectedConversationId=inv-1');

    expect(result.current.selectedConversationId).toBe('inv-1');
  });

  it('reports no selection when the param is absent', () => {
    const { result } = renderUrlParams('/');

    expect(result.current.selectedConversationId).toBeUndefined();
  });

  it('leaves the URL untouched on read, so a shared link is not rewritten', () => {
    const { history } = renderUrlParams('/?selectedConversationId=inv-1&surface=cfo%40corp');

    expect(history.location.search).toBe('?selectedConversationId=inv-1&surface=cfo%40corp');
    expect(history.length).toBe(1);
  });

  it('pushes when opening a conversation, so Back closes the flyout', () => {
    const { result, history } = renderUrlParams('/');
    const initialLength = history.length;

    act(() => result.current.selectConversation('inv-1'));

    expect(history.location.search).toBe('?selectedConversationId=inv-1');
    expect(history.length).toBe(initialLength + 1);
  });

  it('keeps the clicked proposal next to the conversation', () => {
    const { result, history } = renderUrlParams('/');

    act(() => result.current.selectConversation('inv-1', 'prop-1'));

    expect(history.location.search).toBe('?selectedConversationId=inv-1&selectedProposalId=prop-1');
    expect(result.current.selectedProposalId).toBe('prop-1');
  });

  it('drops a stale proposal when a conversation is opened without one', () => {
    const { result, history } = renderUrlParams(
      '/?selectedConversationId=inv-1&selectedProposalId=prop-1'
    );

    act(() => result.current.selectConversation('inv-2'));

    expect(history.location.search).toBe('?selectedConversationId=inv-2');
  });

  it('replaces the id when a different conversation is opened', () => {
    const { result, history } = renderUrlParams('/?selectedConversationId=inv-1');

    act(() => result.current.selectConversation('inv-2'));

    expect(history.location.search).toBe('?selectedConversationId=inv-2');
  });

  it('drops the id when the flyout closes', () => {
    const { result, history } = renderUrlParams('/?selectedConversationId=inv-1');

    act(() => result.current.clearSelectedConversation());

    expect(history.location.search).toBe('');
  });

  it('drops the proposal too when the flyout closes', () => {
    const { result, history } = renderUrlParams(
      '/?selectedConversationId=inv-1&selectedProposalId=prop-1'
    );

    act(() => result.current.clearSelectedConversation());

    expect(history.location.search).toBe('');
  });

  it('preserves unrelated params', () => {
    const { result, history } = renderUrlParams('/?surface=cfo%40corp');

    act(() => result.current.selectConversation('inv-1'));

    expect(new URLSearchParams(history.location.search).get('surface')).toBe('cfo@corp');
  });

  it('carries no tab param: the flyout\u2019s tab state belongs to Agent Builder', () => {
    const { result, history } = renderUrlParams('/');

    act(() => result.current.selectConversation('inv-1'));

    expect(history.location.search).not.toContain('show');
    expect(result.current).not.toHaveProperty('show');
  });

  describe('the trail flyout', () => {
    it('reads the open trail and its view from the URL', () => {
      const { result } = renderUrlParams('/?alert=alert-1&view=graph');

      expect(result.current.trailAlertId).toBe('alert-1');
      expect(result.current.trailView).toBe('graph');
    });

    it('has no trail open, and the summary as its view, when the params are absent', () => {
      const { result } = renderUrlParams('/');

      expect(result.current.trailAlertId).toBeUndefined();
      expect(result.current.trailView).toBe('summary');
    });

    it('reads a view with no trail open, or one that is not known, as the summary', () => {
      expect(renderUrlParams('/?view=graph').result.current.trailView).toBe('summary');
      expect(renderUrlParams('/?alert=alert-1&view=bogus').result.current.trailView).toBe(
        'summary'
      );
    });

    it('reads a trail named by its run like one named by an alert, so a pin can keep the run', () => {
      const { result } = renderUrlParams('/?trail=batch-1&view=graph');

      expect(result.current.trailAlertId).toBeUndefined();
      expect(result.current.trailBatchId).toBe('batch-1');
      expect(result.current.trailView).toBe('graph');
    });

    it('ignores an alert id longer than the trail routes accept', () => {
      const { result } = renderUrlParams(`/?alert=${'x'.repeat(129)}&view=graph`);

      expect(result.current.trailAlertId).toBeUndefined();
      expect(result.current.trailView).toBe('summary');
    });

    it('pushes the alert when a trail opens, so Back closes it', () => {
      const { result, history } = renderUrlParams('/');
      const initialLength = history.length;

      act(() => result.current.openTrail('alert-1'));

      expect(history.location.search).toBe('?alert=alert-1');
      expect(history.length).toBe(initialLength + 1);
      expect(result.current.trailAlertId).toBe('alert-1');
    });

    it('opens on the summary: a view left over from a trail closed earlier is dropped', () => {
      const { result, history } = renderUrlParams('/?alert=alert-1&view=graph');

      act(() => result.current.openTrail('alert-2'));

      expect(history.location.search).toBe('?alert=alert-2');
    });

    it('writes the graph view only, after the alert, and the summary removes it', () => {
      const { result, history } = renderUrlParams('/?alert=alert-1');

      act(() => result.current.setTrailView('graph'));
      expect(history.location.search).toBe('?alert=alert-1&view=graph');

      act(() => result.current.setTrailView('summary'));
      expect(history.location.search).toBe('?alert=alert-1');
    });

    it('writes no view while no trail is open', () => {
      const { result, history } = renderUrlParams('/');

      act(() => result.current.setTrailView('graph'));

      expect(history.location.search).toBe('');
    });

    it('drops the alert and the view when the trail closes', () => {
      const { result, history } = renderUrlParams('/?alert=alert-1&view=graph');

      act(() => result.current.closeTrail());

      expect(history.location.search).toBe('');
    });

    it('leaves the details flyout and unrelated params alone', () => {
      const { result, history } = renderUrlParams(
        '/?selectedConversationId=inv-1&selectedProposalId=prop-1&surface=cfo%40corp'
      );

      act(() => result.current.openTrail('alert-1'));
      act(() => result.current.setTrailView('graph'));
      act(() => result.current.closeTrail());

      expect(history.location.search).toBe(
        '?selectedConversationId=inv-1&selectedProposalId=prop-1&surface=cfo%40corp'
      );
      expect(result.current.selectedConversationId).toBe('inv-1');
    });

    describe('a trail opened from a proposal', () => {
      it('writes the alert and the proposal when it opens, and the graph view after them', () => {
        const { result, history } = renderUrlParams('/?alert=old&only=1&view=graph');
        const initialLength = history.length;

        act(() => result.current.openTrail('alert-1', 'prop-1'));

        expect(history.location.search).toBe('?alert=alert-1&proposal=prop-1');
        expect(history.length).toBe(initialLength + 1);
        expect(result.current.trailAlertId).toBe('alert-1');
        expect(result.current.trailProposalId).toBe('prop-1');

        act(() => result.current.setTrailView('graph'));
        expect(history.location.search).toBe('?alert=alert-1&proposal=prop-1&view=graph');
      });

      it('pins nothing: the alert is only the lookup key', () => {
        const { result } = renderUrlParams('/?alert=alert-1&proposal=prop-1&view=graph');

        expect(result.current.trailAlertId).toBe('alert-1');
        expect(result.current.trailPinnedAlertId).toBeUndefined();
        expect(result.current.trailOnlyPath).toBe(false);
      });

      it('still pins an explicit pin', () => {
        const { result } = renderUrlParams('/?alert=alert-1&proposal=prop-1&pin=alert-2');

        expect(result.current.trailPinnedAlertId).toBe('alert-2');
      });

      it('reads no proposal for a trail opened from an alert, or for no trail at all', () => {
        expect(renderUrlParams('/?alert=alert-1').result.current.trailProposalId).toBeUndefined();
        expect(renderUrlParams('/?proposal=prop-1').result.current.trailProposalId).toBeUndefined();
      });

      it('drops the proposal when a trail opens from an alert, which pins it again', () => {
        const { result, history } = renderUrlParams('/?alert=alert-1&proposal=prop-1&view=graph');

        act(() => result.current.openTrail('alert-3'));

        expect(history.location.search).toBe('?alert=alert-3');
        expect(result.current.trailProposalId).toBeUndefined();
        expect(result.current.trailPinnedAlertId).toBe('alert-3');
      });

      it('replaces the proposal when a trail opens from another one', () => {
        const { result, history } = renderUrlParams('/?alert=alert-1&proposal=prop-1');

        act(() => result.current.openTrail('alert-5', 'prop-2'));

        expect(history.location.search).toBe('?alert=alert-5&proposal=prop-2');
      });

      it('drops the proposal when the trail closes', () => {
        const { result, history } = renderUrlParams('/?alert=alert-1&proposal=prop-1&view=graph');

        act(() => result.current.closeTrail());

        expect(history.location.search).toBe('');
        expect(result.current.trailProposalId).toBeUndefined();
      });

      it('pins an alert of the run it resolved to, dropping the alert and the proposal', () => {
        const { result, history } = renderUrlParams('/?alert=alert-1&proposal=prop-1&view=graph');

        act(() => result.current.pinTrailAlert('alert-2', 'batch-1'));

        expect(history.location.search).toBe('?view=graph&trail=batch-1&pin=alert-2');
        expect(result.current.trailProposalId).toBeUndefined();
        expect(result.current.trailPinnedAlertId).toBe('alert-2');

        act(() => result.current.pinTrailAlert(undefined, 'batch-1'));
        expect(history.location.search).toBe('?view=graph&trail=batch-1');
      });

      it('keeps the proposal when the view changes', () => {
        const { result, history } = renderUrlParams('/?alert=alert-1&proposal=prop-1&view=graph');

        act(() => result.current.setTrailView('summary'));

        expect(history.location.search).toBe('?alert=alert-1&proposal=prop-1');
      });
    });

    describe('the pinned alert', () => {
      it('pins the alert of an alert trail by default, and lets pin override it', () => {
        expect(renderUrlParams('/?alert=a1').result.current.trailPinnedAlertId).toBe('a1');
        expect(renderUrlParams('/?alert=a1&pin=a2').result.current.trailPinnedAlertId).toBe('a2');
      });

      it('reads pin and only of a run trail', () => {
        const { result } = renderUrlParams('/?trail=batch-1&pin=a1&only=1');

        expect(result.current.trailPinnedAlertId).toBe('a1');
        expect(result.current.trailOnlyPath).toBe(true);
      });

      it('has no pin and no only when none is in the URL, or when no trail is open', () => {
        const none = renderUrlParams('/?trail=batch-1').result.current;
        expect(none.trailPinnedAlertId).toBeUndefined();
        expect(none.trailOnlyPath).toBe(false);

        const stale = renderUrlParams('/?pin=a1&only=1').result.current;
        expect(stale.trailPinnedAlertId).toBeUndefined();
        expect(stale.trailOnlyPath).toBe(false);
      });

      it('pins another alert of an alert trail by switching to the run it resolved to', () => {
        const { result, history } = renderUrlParams('/?alert=a1&view=graph&surface=x');
        const initialLength = history.length;

        act(() => result.current.pinTrailAlert('a2', 'batch-1'));

        expect(history.location.search).toBe('?view=graph&surface=x&trail=batch-1&pin=a2');
        expect(history.length).toBe(initialLength + 1);
        expect(result.current.trailBatchId).toBe('batch-1');
        expect(result.current.trailAlertId).toBeUndefined();
        expect(result.current.trailPinnedAlertId).toBe('a2');
      });

      it('unpins an alert trail by opening the run it resolved to, keeping the view', () => {
        const { result, history } = renderUrlParams('/?alert=a1&only=1&view=graph');

        act(() => result.current.pinTrailAlert(undefined, 'batch-1'));

        expect(history.location.search).toBe('?view=graph&trail=batch-1');
        expect(result.current.trailPinnedAlertId).toBeUndefined();
        expect(result.current.trailOnlyPath).toBe(false);
        expect(result.current.trailView).toBe('graph');
      });

      it('pins and unpins a run trail with pin, and Back steps through it', () => {
        const { result, history } = renderUrlParams('/?trail=batch-1&only=1&view=graph');
        act(() => result.current.pinTrailAlert('a2', 'batch-1'));
        expect(history.location.search).toContain('pin=a2');

        act(() => result.current.pinTrailAlert(undefined, 'batch-1'));
        expect(new URLSearchParams(history.location.search).has('pin')).toBe(false);
        expect(new URLSearchParams(history.location.search).has('only')).toBe(false);

        act(() => history.goBack());
        expect(result.current.trailPinnedAlertId).toBe('a2');
      });

      it('turns only on and off', () => {
        const { result, history } = renderUrlParams('/?alert=a1');

        act(() => result.current.setTrailOnlyPath(true));
        expect(history.location.search).toBe('?alert=a1&only=1');
        expect(result.current.trailOnlyPath).toBe(true);

        act(() => result.current.setTrailOnlyPath(false));
        expect(history.location.search).toBe('?alert=a1');
      });

      it('drops trail, pin and only when the trail closes, and a stale pin when another opens', () => {
        const { result, history } = renderUrlParams('/?trail=batch-1&pin=a2&only=1&view=graph');

        act(() => result.current.closeTrail());
        expect(history.location.search).toBe('');

        act(() => history.push('/?trail=batch-1&pin=a2&only=1&view=graph'));
        act(() => result.current.openTrail('alert-5'));
        expect(history.location.search).toBe('?alert=alert-5');
      });

      it('leaves the details flyout and unrelated params alone', () => {
        const { result, history } = renderUrlParams('/?selectedConversationId=inv-1&surface=x');

        act(() => result.current.openTrail('a1'));
        act(() => result.current.pinTrailAlert('a2', 'batch-1'));
        act(() => result.current.closeTrail());

        expect(history.location.search).toBe('?selectedConversationId=inv-1&surface=x');
      });
    });
  });
});
