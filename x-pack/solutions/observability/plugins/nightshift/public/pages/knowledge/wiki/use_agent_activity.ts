/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useState } from 'react';
import { EMPTY, switchMap } from 'rxjs';
import { ChatEventType } from '@kbn/agent-builder-common';
import { useQueryClient } from '@kbn/react-query';
import { useKibana } from '../../../hooks/use_kibana';
import { WIKI_PAGES_QUERY_KEY } from './use_wiki';

/** What the agent can write to while it gathers context, read again as it works. */
const OWNERSHIP_QUERY_KEY = ['nightshift.ownership'] as const;
const LEARNED_IN_QUERY_KEY = ['nightshift.learnedIn'] as const;
/** No more than one re-read this often while tool results stream in. */
const THROTTLE_MS = 1500;

/**
 * True while an agent chat is open. Whatever the agent writes (a wiki page, a suggested owner)
 * should show where the person is looking without a reload, so while a chat is open this also
 * reads the ownership and wiki lists again whenever a tool finishes and when a round ends
 * (`refresh: false` for a caller that only needs to know a chat is open).
 */
export const useAgentActivity = ({ refresh: shouldRefresh = true } = {}): boolean => {
  const events = useKibana().services.agentBuilder?.events;
  const queryClient = useQueryClient();
  const [isActive, setIsActive] = useState(false);

  useEffect(() => {
    if (!events) {
      return;
    }
    let last = 0;
    const refresh = (force: boolean) => {
      if (!shouldRefresh) {
        return;
      }
      const now = Date.now();
      if (!force && now - last < THROTTLE_MS) {
        return;
      }
      last = now;
      void queryClient.invalidateQueries({ queryKey: OWNERSHIP_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: WIKI_PAGES_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: LEARNED_IN_QUERY_KEY });
    };
    const subscription = events.ui.activeConversation$
      .pipe(
        switchMap((active) => {
          setIsActive(active !== null);
          return active?.id ? events.getChatEvents$(active.id) : EMPTY;
        })
      )
      .subscribe((event) => {
        if (event.type === ChatEventType.toolResult) {
          refresh(false);
        } else if (
          event.type === ChatEventType.roundComplete ||
          event.type === ChatEventType.roundInterrupted
        ) {
          refresh(true);
        }
      });
    return () => subscription.unsubscribe();
  }, [events, queryClient, shouldRefresh]);

  return isActive;
};
