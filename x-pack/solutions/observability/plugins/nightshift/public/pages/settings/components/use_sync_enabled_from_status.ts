/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, type Dispatch, type SetStateAction } from 'react';

/**
 * Reconcile a settings hook's local `enabled` flag with the live value from
 * maintenance status (after pause/resume).
 *
 * Local state only: the status is a read of what the server holds, and it can
 * be older than the server's latest change, so writing it back to uiSettings
 * could undo that change without updating the workflow that goes with it.
 *
 * Dirty drafts: when the user has already toggled `enabled` locally (draft
 * differs from saved), only `saved` is synced so an unsaved edit is not
 * clobbered by the next status poll.
 */
export const useSyncEnabledFromStatus = <T extends { enabled: boolean }>({
  enabledFromStatus,
  setSaved,
  setDraft,
}: {
  enabledFromStatus: boolean | undefined;
  setSaved: Dispatch<SetStateAction<T>>;
  setDraft: Dispatch<SetStateAction<T>>;
}): void => {
  useEffect(() => {
    if (enabledFromStatus === undefined) {
      return;
    }

    let savedEnabledBefore = false;
    setSaved((previous) => {
      savedEnabledBefore = previous.enabled;
      return previous.enabled === enabledFromStatus
        ? previous
        : { ...previous, enabled: enabledFromStatus };
    });
    setDraft((previous) => {
      const draftDirtyOnEnabled = previous.enabled !== savedEnabledBefore;
      if (draftDirtyOnEnabled) {
        return previous;
      }
      return previous.enabled === enabledFromStatus
        ? previous
        : { ...previous, enabled: enabledFromStatus };
    });
  }, [enabledFromStatus, setSaved, setDraft]);
};
