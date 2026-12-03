/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ScopedHistory } from '@kbn/core/public';
import { toMountPoint } from '@kbn/react-kibana-mount';
import {
  UnitLeaveModal,
  UNIT_LEAVE_MODAL_TITLE_ID,
  type UnitLeaveModalProps,
} from '../components/stream_management/data_management/stream_detail_canvas/unit_leave_modal';
import { useKibana } from './use_kibana';

/**
 * `block` callbacks get the parent-level pathname, `history.location` the scoped one. createHref
 * brings both to the same form. It runs per transition because every push moves the location.
 */
const isCurrentPage = (history: ScopedHistory, pathname: string): boolean =>
  history.createHref({ pathname }, { prependBasePath: false }) ===
  history.createHref({ pathname: history.location.pathname });

const allowSamePageNavigation = (history: ScopedHistory): ScopedHistory =>
  Object.create(history, {
    block: {
      value: (prompt?: Parameters<ScopedHistory['block']>[0]) =>
        typeof prompt === 'function'
          ? history.block((location, action) =>
              isCurrentPage(history, location.pathname) ? undefined : prompt(location, action)
            )
          : history.block(prompt),
    },
  });

export interface PageLeaveChoices {
  changeCount: number;
  newSourceNames: readonly string[];
  isSaveBlocked: boolean;
  /** Opens the review modal and resolves whether the Map saved. */
  reviewAndSave: () => Promise<boolean>;
  /** Resolves why the Discard failed, or nothing once it went through. */
  discard: () => Promise<Error | undefined>;
}

type LeaveModalChoices = Pick<PageLeaveChoices, 'changeCount' | 'newSourceNames' | 'isSaveBlocked'>;

interface ChoicesStore {
  subscribe: (listener: () => void) => () => void;
  getChoices: () => LeaveModalChoices;
  setChoices: (choices: LeaveModalChoices) => void;
}

const createChoicesStore = (initial: LeaveModalChoices): ChoicesStore => {
  let current = initial;
  const listeners = new Set<() => void>();
  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getChoices: () => current,
    setChoices: (choices) => {
      current = choices;
      listeners.forEach((listener) => listener());
    },
  };
};

const LiveUnitLeaveModal = ({
  store,
  ...props
}: Omit<UnitLeaveModalProps, keyof LeaveModalChoices> & { store: ChoicesStore }) => {
  const choices = useSyncExternalStore(store.subscribe, store.getChoices);
  return <UnitLeaveModal {...props} {...choices} />;
};

/** Navigation that keeps the pathname goes through. The browser prompt covers reload and close. */
export const usePageLeavePrompt = ({
  hasUnsavedChanges,
  ...choices
}: PageLeaveChoices & { hasUnsavedChanges: boolean }): void => {
  const {
    appParams: { history },
    core,
  } = useKibana();
  const pageHistory = useMemo(() => allowSamePageNavigation(history), [history]);
  // The open modal reads new choices through this ref and `store`, so they never swap the block.
  // A swapped block survives the modal's unblock() and stops the navigation.
  const choicesRef = useRef(choices);
  choicesRef.current = choices;
  const { changeCount, newSourceNames, isSaveBlocked } = choices;
  const [store] = useState(() =>
    createChoicesStore({ changeCount, newSourceNames, isSaveBlocked })
  );
  useEffect(() => {
    store.setChoices({ changeCount, newSourceNames, isSaveBlocked });
  }, [changeCount, newSourceNames, isSaveBlocked, store]);

  useEffect(() => {
    if (!hasUnsavedChanges) {
      return;
    }
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [hasUnsavedChanges]);

  useEffect(() => {
    if (!hasUnsavedChanges) {
      return;
    }
    const {
      http,
      application: { navigateToUrl },
      overlays,
    } = core;
    const unblock = pageHistory.block((state) => {
      const leave = () => {
        unblock();
        navigateToUrl(http.basePath.prepend(state.pathname) + state.search + state.hash, {
          state: state.state,
        });
      };
      // Escape closes core's modal at any time, which means staying, even during a Discard.
      let isOpen = true;
      const modal = overlays.openModal(
        toMountPoint(
          <LiveUnitLeaveModal
            store={store}
            onStay={() => modal.close()}
            onSave={async () => {
              modal.close();
              if (await choicesRef.current.reviewAndSave()) {
                leave();
              }
            }}
            onDiscard={() => choicesRef.current.discard()}
            onDiscarded={() => {
              if (isOpen) {
                modal.close();
                leave();
              }
            }}
          />,
          core
        ),
        {
          'data-test-subj': 'streamsCanvasLeaveModal',
          'aria-labelledby': UNIT_LEAVE_MODAL_TITLE_ID,
        }
      );
      modal.onClose.then(() => {
        isOpen = false;
      });
      return false;
    });
    return unblock;
  }, [hasUnsavedChanges, pageHistory, core, store]);
};
