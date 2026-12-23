/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { EuiLiveAnnouncer } from '@elastic/eui';
import { i18n } from '@kbn/i18n';

import type { DataGridCommandFailureReason } from './data_grid_api';

interface DataGridAnnouncements {
  readonly liveRegion: React.ReactElement;
  readonly contentEntryHint: React.ReactElement;
  readonly contentEntryHintId: string;
  readonly detailsEntryHint: React.ReactElement;
  readonly detailsEntryHintId: string;
  readonly activationHint: React.ReactElement;
  readonly activationHintId: string;
  /** Announces a consumer's message, such as the result of a control cell's action. */
  readonly announce: (message: string) => void;
  readonly announceCopySuccess: () => void;
  readonly announceCopyFailure: () => void;
  readonly announceCopyNoValue: () => void;
  readonly announceCommandFailure: (reason: DataGridCommandFailureReason) => void;
  readonly announceRowsBecameEmpty: () => void;
  readonly announceCellContentEntered: () => void;
}

interface AnnouncementEvent {
  readonly id: number;
  readonly message: string;
}

const ANNOUNCEMENT_TIMEOUT_MS = 2000;

export const useDataGridAnnouncements = (): DataGridAnnouncements => {
  const contentEntryHintId = useId();
  const detailsEntryHintId = useId();
  const activationHintId = useId();
  const [announcement, setAnnouncement] = useState<AnnouncementEvent>();
  const announce = useCallback((message: string) => {
    setAnnouncement((previous) => ({ id: (previous?.id ?? 0) + 1, message }));
  }, []);
  useEffect(() => {
    if (!announcement) {
      return;
    }

    const timeout = window.setTimeout(() => {
      setAnnouncement((current) => (current?.id === announcement.id ? undefined : current));
    }, ANNOUNCEMENT_TIMEOUT_MS);

    return () => window.clearTimeout(timeout);
  }, [announcement]);
  const announceCopySuccess = useCallback(() => {
    announce(
      i18n.translate('discoverDataGrid.accessibility.copySuccessDetail', {
        defaultMessage: 'Cell value copied.',
      })
    );
  }, [announce]);
  const announceCopyFailure = useCallback(() => {
    announce(
      i18n.translate('discoverDataGrid.accessibility.copyFailureErrorMessage', {
        defaultMessage: 'Cell value could not be copied.',
      })
    );
  }, [announce]);
  const announceCopyNoValue = useCallback(() => {
    announce(
      i18n.translate('discoverDataGrid.accessibility.copyNoValueDescription', {
        defaultMessage: 'This cell has no value to copy.',
      })
    );
  }, [announce]);
  const announceCommandFailure = useCallback(
    (reason: DataGridCommandFailureReason) => {
      switch (reason) {
        case 'row_not_found':
          announce(
            i18n.translate('discoverDataGrid.accessibility.missingRowErrorMessage', {
              defaultMessage: 'Could not find the requested grid row.',
            })
          );
          break;
        case 'column_not_found':
          announce(
            i18n.translate('discoverDataGrid.accessibility.missingColumnErrorMessage', {
              defaultMessage: 'Could not find the requested grid column.',
            })
          );
          break;
        case 'scroll_failed':
          announce(
            i18n.translate('discoverDataGrid.accessibility.scrollFailureErrorMessage', {
              defaultMessage: 'Could not move to the requested grid cell.',
            })
          );
          break;
      }
    },
    [announce]
  );
  const announceRowsBecameEmpty = useCallback(() => {
    announce(
      i18n.translate('discoverDataGrid.accessibility.noRowsDescription', {
        defaultMessage: 'No rows remain in the grid.',
      })
    );
  }, [announce]);
  const announceCellContentEntered = useCallback(() => {
    announce(
      i18n.translate('discoverDataGrid.accessibility.cellContentExitDescription', {
        defaultMessage: 'Press the Escape key to return to the cell.',
      })
    );
  }, [announce]);
  const liveMessage = useMemo(
    () => <span key={announcement?.id ?? 0}>{announcement?.message}</span>,
    [announcement]
  );

  return {
    liveRegion: (
      <EuiLiveAnnouncer role="status" aria-live="polite" clearAfterMs={false}>
        {liveMessage}
      </EuiLiveAnnouncer>
    ),
    contentEntryHint: (
      <span id={contentEntryHintId} hidden>
        {i18n.translate('discoverDataGrid.accessibility.cellContentEntryDescription', {
          defaultMessage: "Press the Enter key to interact with this cell's contents.",
        })}
      </span>
    ),
    contentEntryHintId,
    detailsEntryHint: (
      <span id={detailsEntryHintId} hidden>
        {i18n.translate('discoverDataGrid.accessibility.cellDetailsEntryDescription', {
          defaultMessage: 'Press the Enter key to expand this cell.',
        })}
      </span>
    ),
    detailsEntryHintId,
    activationHint: (
      <span id={activationHintId} hidden>
        {i18n.translate('discoverDataGrid.accessibility.cellActivationDescription', {
          defaultMessage: 'Press the Enter key to activate this cell.',
        })}
      </span>
    ),
    activationHintId,
    announce,
    announceCopySuccess,
    announceCopyFailure,
    announceCopyNoValue,
    announceCommandFailure,
    announceRowsBecameEmpty,
    announceCellContentEntered,
  };
};
