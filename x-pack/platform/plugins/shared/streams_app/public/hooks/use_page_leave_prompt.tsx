/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import useObservable from 'react-use/lib/useObservable';
import { BehaviorSubject } from 'rxjs';
import type { ScopedHistory } from '@kbn/core/public';
import { toMountPoint } from '@kbn/react-kibana-mount';
import {
  UnitLeaveModal,
  UNIT_LEAVE_MODAL_TITLE_ID,
  type UnitLeaveModalProps,
} from '../components/stream_management/data_management/stream_detail_canvas/unit_leave_modal';
import { useKibana } from './use_kibana';

// `block` callbacks get the parent-level pathname and `history.location` the scoped one, so
// createHref brings both to one form, on every transition since every push moves the location.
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
  newSourceCount: number;
  isSaveBlocked: boolean;
  /** Opens the review modal and resolves whether the Map saved. */
  reviewAndSave: () => Promise<boolean>;
  /** Resolves why the Discard failed, or nothing once it went through. */
  discard: () => Promise<Error | undefined>;
}

type LeaveModalChoices = Pick<PageLeaveChoices, 'changeCount' | 'newSourceCount' | 'isSaveBlocked'>;

const LiveUnitLeaveModal = ({
  choices$,
  ...props
}: Omit<UnitLeaveModalProps, keyof LeaveModalChoices> & {
  choices$: BehaviorSubject<LeaveModalChoices>;
}) => {
  const choices = useObservable(choices$, choices$.getValue());
  return <UnitLeaveModal {...props} {...choices} />;
};

/** Asks before navigating to another pathname, leaving reload and close to the browser prompt. */
export const usePageLeavePrompt = ({
  hasUnsavedChanges,
  ...choices
}: PageLeaveChoices & { hasUnsavedChanges: boolean }): void => {
  const {
    appParams: { history },
    core,
  } = useKibana();
  const pageHistory = useMemo(() => allowSamePageNavigation(history), [history]);
  // The open modal reads new choices through this ref and `choices$`, so they never swap the block.
  // A swapped block survives the modal's unblock() and stops the navigation.
  const choicesRef = useRef(choices);
  choicesRef.current = choices;
  const { changeCount, newSourceCount, isSaveBlocked } = choices;
  const [choices$] = useState(
    () => new BehaviorSubject<LeaveModalChoices>({ changeCount, newSourceCount, isSaveBlocked })
  );
  useEffect(() => {
    choices$.next({ changeCount, newSourceCount, isSaveBlocked });
  }, [changeCount, newSourceCount, isSaveBlocked, choices$]);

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
            choices$={choices$}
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
  }, [hasUnsavedChanges, pageHistory, core, choices$]);
};
