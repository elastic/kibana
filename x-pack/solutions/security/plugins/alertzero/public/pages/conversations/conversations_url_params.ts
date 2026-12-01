/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo } from 'react';
import { useHistory, useLocation } from 'react-router-dom';
import {
  TRAIL_ALERT_PARAM,
  TRAIL_VIEW_PARAM,
  parseTrailUrlState,
  type TrailView,
} from '../trails/trail_url_state';

export const SELECTED_CONVERSATION_ID_PARAM = 'selectedConversationId';
export const SELECTED_PROPOSAL_ID_PARAM = 'selectedProposalId';

export interface ConversationsUrlParams {
  /** Conversation whose details flyout is open, from the URL. */
  selectedConversationId?: string;
  /** Proposal whose card was clicked to open the flyout, from the URL. */
  selectedProposalId?: string;
  selectConversation: (id: string, proposalId?: string) => void;
  /** Closes the flyout, leaving a history entry so Back reopens it. */
  clearSelectedConversation: () => void;
  /** Alert whose trail flyout is open, from the URL (`alert`, as on the Trails page). */
  trailAlertId?: string;
  /** What the open trail flyout shows (`view=graph` for the graph, else the summary). */
  trailView: TrailView;
  /** Opens the trail of an alert on its summary; Back closes it. */
  openTrail: (alertId: string) => void;
  /** Switches the open trail between the summary and the graph. */
  setTrailView: (view: TrailView) => void;
  closeTrail: () => void;
}

/**
 * Keeps the details flyout, and the trail flyout, in the URL so they survive a reload and a shared link.
 *
 * The URL is the only source of truth for which flyout is open: opening one is a navigation, and
 * the flyout itself is opened by an effect watching this value, so a click and a cold landing on
 * the same link take the identical path.
 *
 * Opening and closing push, so Back closes the flyout. The flyout's own tab state belongs to Agent
 * Builder and is deliberately not mirrored here. Flyouts stacked on it get their own history
 * entries (see `useInvestigationFlyoutBrowserHistory`), so Back returns to it first.
 */
export const useConversationsUrlParams = (): ConversationsUrlParams => {
  const history = useHistory();
  const { pathname, search } = useLocation();

  const selectedConversationId = useMemo(
    () => new URLSearchParams(search).get(SELECTED_CONVERSATION_ID_PARAM) ?? undefined,
    [search]
  );

  const selectedProposalId = useMemo(
    () => new URLSearchParams(search).get(SELECTED_PROPOSAL_ID_PARAM) ?? undefined,
    [search]
  );

  // The Trails page reads the same params with the same parser, so a trail link means the same on both.
  const { trailAlertId, trailView } = useMemo(() => {
    const { alert, view } = parseTrailUrlState(search);
    return { trailAlertId: alert, trailView: alert ? view : ('summary' as const) };
  }, [search]);

  const navigate = useCallback(
    (mutate: (params: URLSearchParams) => void) => {
      const params = new URLSearchParams(search);
      mutate(params);

      const nextSearch = params.toString();
      history.push({ pathname, search: nextSearch ? `?${nextSearch}` : '' });
    },
    [history, pathname, search]
  );

  const selectConversation = useCallback(
    (id: string, proposalId?: string) =>
      navigate((params) => {
        params.set(SELECTED_CONVERSATION_ID_PARAM, id);
        if (proposalId) {
          params.set(SELECTED_PROPOSAL_ID_PARAM, proposalId);
        } else {
          params.delete(SELECTED_PROPOSAL_ID_PARAM);
        }
      }),
    [navigate]
  );

  const clearSelectedConversation = useCallback(
    () =>
      navigate((params) => {
        params.delete(SELECTED_CONVERSATION_ID_PARAM);
        params.delete(SELECTED_PROPOSAL_ID_PARAM);
      }),
    [navigate]
  );

  const openTrail = useCallback(
    (alertId: string) =>
      navigate((params) => {
        params.set(TRAIL_ALERT_PARAM, alertId);
        params.delete(TRAIL_VIEW_PARAM);
      }),
    [navigate]
  );

  const setTrailView = useCallback(
    (view: TrailView) => {
      // The view is only written while a trail is open, as on the Trails page.
      if (!trailAlertId) return;
      navigate((params) => {
        if (view === 'graph') {
          params.set(TRAIL_VIEW_PARAM, view);
        } else {
          params.delete(TRAIL_VIEW_PARAM);
        }
      });
    },
    [navigate, trailAlertId]
  );

  const closeTrail = useCallback(
    () =>
      navigate((params) => {
        params.delete(TRAIL_ALERT_PARAM);
        params.delete(TRAIL_VIEW_PARAM);
      }),
    [navigate]
  );

  return {
    selectedConversationId,
    selectedProposalId,
    selectConversation,
    clearSelectedConversation,
    trailAlertId,
    trailView,
    openTrail,
    setTrailView,
    closeTrail,
  };
};
