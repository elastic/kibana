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
  TRAIL_ONLY_PARAM,
  TRAIL_PIN_PARAM,
  TRAIL_PROPOSAL_PARAM,
  TRAIL_VIEW_PARAM,
  getEffectivePin,
  getPinUrlState,
  parseTrailUrlState,
  type TrailView,
} from '../trails/trail_url_state';

const TRAIL_PARAM = 'trail';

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
  /**
   * Run whose trail flyout is open (`trail`, as on the Trails page): what an alert trail becomes once
   * another alert is pinned, so the same run stays on screen.
   */
  trailBatchId?: string;
  /**
   * Proposal the open trail was opened from (`proposal`, the queue's "View trail"). While it is
   * set, `alert` is only the lookup key and pins nothing.
   */
  trailProposalId?: string;
  /** What the open trail flyout shows (`view=graph` for the graph, else the summary). */
  trailView: TrailView;
  /** The alert the open trail is pinned to: `pin`, else the alert it was opened for (none from a proposal). */
  trailPinnedAlertId?: string;
  /** Draws only the pinned alert's path. */
  trailOnlyPath: boolean;
  /**
   * Opens the trail of an alert on its summary; Back closes it. With `proposalId` the trail is
   * opened from that proposal: `alertId` is the lookup key and is not pinned.
   */
  openTrail: (alertId: string, proposalId?: string) => void;
  /**
   * Pins an alert of the open trail, or unpins with `undefined`. `batchExecutionId` is the run the
   * trail resolved to: an alert trail leaves `alert=` for `trail=<run>` so it keeps showing that run.
   */
  pinTrailAlert: (alertId: string | undefined, batchExecutionId: string) => void;
  setTrailOnlyPath: (onlyPath: boolean) => void;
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
  const trailState = useMemo(() => parseTrailUrlState(search), [search]);
  const {
    alert: trailAlertId,
    trail: trailBatchId,
    proposal: trailProposalId,
    pin,
    onlyPath: trailOnlyPath,
  } = trailState;
  const isTrailOpen = Boolean(trailAlertId || trailBatchId);
  const trailView = isTrailOpen ? trailState.view : ('summary' as const);
  const trailPinnedAlertId = getEffectivePin({
    pin,
    alert: trailAlertId,
    proposal: trailProposalId,
  });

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
    (alertId: string, proposalId?: string) =>
      navigate((params) => {
        params.set(TRAIL_ALERT_PARAM, alertId);
        if (proposalId) {
          params.set(TRAIL_PROPOSAL_PARAM, proposalId);
        } else {
          params.delete(TRAIL_PROPOSAL_PARAM);
        }
        params.delete(TRAIL_PARAM);
        params.delete(TRAIL_PIN_PARAM);
        params.delete(TRAIL_ONLY_PARAM);
        params.delete(TRAIL_VIEW_PARAM);
      }),
    [navigate]
  );

  const setTrailView = useCallback(
    (view: TrailView) => {
      // The view is only written while a trail is open, as on the Trails page.
      if (!isTrailOpen) return;
      navigate((params) => {
        if (view === 'graph') {
          params.set(TRAIL_VIEW_PARAM, view);
        } else {
          params.delete(TRAIL_VIEW_PARAM);
        }
      });
    },
    [isTrailOpen, navigate]
  );

  const pinTrailAlert = useCallback(
    (alertId: string | undefined, batchExecutionId: string) => {
      const next = getPinUrlState(
        {
          trail: trailBatchId,
          alert: trailAlertId,
          proposal: trailProposalId,
          pin,
          onlyPath: trailOnlyPath,
        },
        batchExecutionId,
        alertId
      );
      navigate((params) => {
        const write = (name: string, value: string | undefined) => {
          if (value === undefined) {
            params.delete(name);
          } else {
            params.set(name, value);
          }
        };
        write(TRAIL_PARAM, next.trail);
        write(TRAIL_ALERT_PARAM, next.alert);
        write(TRAIL_PROPOSAL_PARAM, next.proposal);
        write(TRAIL_PIN_PARAM, next.pin);
        write(TRAIL_ONLY_PARAM, next.onlyPath ? '1' : undefined);
      });
    },
    [navigate, pin, trailAlertId, trailBatchId, trailOnlyPath, trailProposalId]
  );

  const setTrailOnlyPath = useCallback(
    (onlyPath: boolean) =>
      navigate((params) => {
        if (onlyPath) {
          params.set(TRAIL_ONLY_PARAM, '1');
        } else {
          params.delete(TRAIL_ONLY_PARAM);
        }
      }),
    [navigate]
  );

  const closeTrail = useCallback(
    () =>
      navigate((params) => {
        params.delete(TRAIL_ALERT_PARAM);
        params.delete(TRAIL_PARAM);
        params.delete(TRAIL_PROPOSAL_PARAM);
        params.delete(TRAIL_PIN_PARAM);
        params.delete(TRAIL_ONLY_PARAM);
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
    trailBatchId,
    trailProposalId,
    trailView,
    trailPinnedAlertId,
    trailOnlyPath,
    openTrail,
    pinTrailAlert,
    setTrailOnlyPath,
    setTrailView,
    closeTrail,
  };
};
