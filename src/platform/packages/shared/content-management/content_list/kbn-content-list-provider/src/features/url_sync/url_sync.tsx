/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useEffect, useRef, useState } from 'react';
import { useHistory } from 'react-router-dom';
import { useContentListConfig } from '../../context';
import { useContentListState } from '../../state';
import type { ContentListAction, ContentListState } from '../../state';
import { CONTENT_LIST_ACTIONS } from '../../state';
import {
  decodeNewShape,
  encodeUrlState,
  getInitialQueryText,
  hasNewShapeParams,
  mergeAndStringify,
  parseSearch,
} from './url_codec';
import type { AllowedSorts, SortState } from '../sorting';
import type { HydratedUrlState, UrlStateSlices } from './types';
import { decodeLegacyParams } from './legacy_decoder';
import { useInRouterContext } from './router_context';
import { claimUrlSyncSlot, type UrlSyncSlotClaim } from './coordinator';

type ClientStateSlices = Pick<ContentListState, 'queryText' | 'sort'>;
type Dispatch = React.Dispatch<ContentListAction>;

interface ContentListUrlSyncProps {
  /** The opening sort resolved when the list mounts. */
  initialSort: SortState;
}

const warnUnknownUrlValue = (key: string, value: unknown): void => {
  if (process.env.NODE_ENV !== 'production') {
    globalThis.console.warn(`[ContentListUrlSync] Ignoring unknown URL ${key} value`, value);
  }
};

const decodeUrlState = (
  search: string,
  isAllowed: AllowedSorts['isAllowed'],
  initialSort: ClientStateSlices['sort']
): HydratedUrlState => {
  const params = parseSearch(search);
  if (hasNewShapeParams(params)) {
    const newShapeState = decodeNewShape(search, isAllowed, initialSort, (value) =>
      warnUnknownUrlValue('sort', value)
    );
    return { kind: Object.keys(newShapeState).length > 0 ? 'new' : 'empty', state: newShapeState };
  }
  const legacy = decodeLegacyParams(params, isAllowed, warnUnknownUrlValue);
  if (legacy) {
    return { kind: 'legacy', state: legacy.state, consumed: legacy.consumed };
  }

  return { kind: 'empty', state: {} };
};

const getExpectedHydratedState = (
  decoded: UrlStateSlices,
  current: ClientStateSlices
): UrlStateSlices => ({
  queryText: decoded.queryText ?? current.queryText,
  sort: decoded.sort ?? current.sort,
});

const dispatchDecodedSlices = (
  decoded: UrlStateSlices,
  dispatch: Dispatch,
  current: ClientStateSlices
): void => {
  if (decoded.queryText !== undefined && decoded.queryText !== current.queryText) {
    dispatch({
      type: CONTENT_LIST_ACTIONS.SET_QUERY,
      payload: { queryText: decoded.queryText },
    });
  }

  if (
    decoded.sort &&
    (decoded.sort.field !== current.sort.field || decoded.sort.direction !== current.sort.direction)
  ) {
    dispatch({ type: CONTENT_LIST_ACTIONS.SET_SORT, payload: decoded.sort });
  }
};

const dispatchAllSlices = (
  resolved: Required<UrlStateSlices>,
  dispatch: Dispatch,
  current: ClientStateSlices
): void => {
  if (resolved.queryText !== current.queryText) {
    dispatch({
      type: CONTENT_LIST_ACTIONS.SET_QUERY,
      payload: { queryText: resolved.queryText },
    });
  }

  if (
    resolved.sort.field !== current.sort.field ||
    resolved.sort.direction !== current.sort.direction
  ) {
    dispatch({ type: CONTENT_LIST_ACTIONS.SET_SORT, payload: resolved.sort });
  }
};

/**
 * The content list URL sync component.
 *
 * @returns The content list URL sync component.
 */
export const ContentListUrlSync = ({
  initialSort,
}: ContentListUrlSyncProps): JSX.Element | null => {
  const { features } = useContentListConfig();
  const inRouterContext = useInRouterContext();

  if (features.urlSync === false || !inRouterContext) {
    return null;
  }
  return <ContentListUrlSyncSlot initialSort={initialSort} />;
};

/**
 * Coordinates URL ownership when more than one URL-syncing list is mounted on
 * the same `history`. The first to mount becomes the primary and renders
 * {@link ContentListUrlSyncInner}; subsequent mounts log a one-shot dev warning
 * and render nothing so they do not collide with the primary on the same
 * `q`/`sort` keys. See [`coordinator.ts`](./coordinator.ts) for the long-term
 * direction (per-instance URL key namespacing).
 */
const ContentListUrlSyncSlot = ({ initialSort }: ContentListUrlSyncProps): JSX.Element | null => {
  const history = useHistory();
  const { id, queryKeyScope } = useContentListConfig();
  const [claim, setClaim] = useState<UrlSyncSlotClaim | null>(null);
  const hasWarnedRef = useRef(false);
  const label = id ?? queryKeyScope;

  useEffect(() => {
    const slot = claimUrlSyncSlot(history, label);
    setClaim(slot);
    return () => {
      slot.release();
      setClaim(null);
    };
  }, [history, label]);

  if (!claim) {
    return null;
  }

  if (!claim.isPrimary) {
    if (!hasWarnedRef.current) {
      hasWarnedRef.current = true;
      if (process.env.NODE_ENV !== 'production') {
        const primary = claim.primaryLabel ?? '<unknown>';
        const secondary = label ?? '<unknown>';
        globalThis.console.warn(
          `[ContentListUrlSync] Multiple URL-syncing lists detected on this route. ` +
            `Only the first ("${primary}") will sync with the URL; "${secondary}" is disabled. ` +
            `Set features.urlSync: false on secondary lists to silence this warning.`
        );
      }
    }
    return null;
  }

  return <ContentListUrlSyncInner initialSort={initialSort} />;
};

/**
 * The inner content list URL sync component. It is used to sync the URL state with the content list state.
 *
 * @returns The inner content list URL sync component.
 */
const ContentListUrlSyncInner = ({ initialSort }: ContentListUrlSyncProps): null => {
  const history = useHistory();
  const {
    features,
    allowedSorts: { isAllowed },
  } = useContentListConfig();
  const { state, dispatch } = useContentListState();
  const initialQueryText = getInitialQueryText(features.search);
  const [hydrated, setHydrated] = useState(false);
  const lastAppliedSearchRef = useRef<string | null>(null);
  const latest = useRef({ state, isAllowed, initialQueryText });

  useEffect(() => {
    latest.current = { state, isAllowed, initialQueryText };
  }, [state, isAllowed, initialQueryText]);

  useEffect(() => {
    if (hydrated) {
      return;
    }

    const result = decodeUrlState(history.location.search, isAllowed, initialSort);
    const currentState = latest.current.state;
    const expectedState = getExpectedHydratedState(result.state, currentState);
    const expectedSearch = mergeAndStringify(
      history.location.search,
      encodeUrlState(expectedState, isAllowed, initialSort)
    );
    const canonicalUrlSearch = mergeAndStringify(
      history.location.search,
      encodeUrlState(result.state, isAllowed, initialSort),
      result.consumed
    );

    lastAppliedSearchRef.current = expectedSearch;
    dispatchDecodedSlices(result.state, dispatch, currentState);

    if (canonicalUrlSearch !== history.location.search) {
      history.replace({ search: canonicalUrlSearch });
    }

    setHydrated(true);
  }, [dispatch, history, hydrated, initialSort, isAllowed]);

  useEffect(() => {
    if (!hydrated) {
      return;
    }

    const encoded = encodeUrlState(
      { queryText: state.queryText, sort: state.sort },
      isAllowed,
      initialSort
    );
    const nextSearch = mergeAndStringify(history.location.search, encoded);

    if (nextSearch === history.location.search || nextSearch === lastAppliedSearchRef.current) {
      return;
    }

    lastAppliedSearchRef.current = nextSearch;
    history.replace({ search: nextSearch });
  }, [history, hydrated, initialSort, isAllowed, state.queryText, state.sort]);

  useEffect(
    () =>
      history.listen((location) => {
        const {
          state: currentState,
          isAllowed: isSortAllowed,
          initialQueryText: defaultQueryText,
        } = latest.current;
        const decoded = decodeNewShape(location.search, isSortAllowed, initialSort, (value) =>
          warnUnknownUrlValue('sort', value)
        );
        const resolved = {
          queryText: decoded.queryText ?? defaultQueryText,
          sort: decoded.sort ?? initialSort,
        };
        lastAppliedSearchRef.current = mergeAndStringify(
          location.search,
          encodeUrlState(resolved, isSortAllowed, initialSort)
        );
        dispatchAllSlices(resolved, dispatch, currentState);
      }),
    [dispatch, history, initialSort]
  );

  return null;
};
