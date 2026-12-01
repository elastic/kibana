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

    it('reads the graph view as the summary when only a batch is named: the home page opens trails by alert', () => {
      const { result } = renderUrlParams('/?trail=batch-1&view=graph');

      expect(result.current.trailAlertId).toBeUndefined();
      expect(result.current.trailView).toBe('summary');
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
  });
});
