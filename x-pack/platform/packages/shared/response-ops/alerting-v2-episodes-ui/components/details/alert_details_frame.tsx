/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { getFlyoutManagerStore } from '@elastic/eui';
import type { EuiFlyoutMenuPagination } from '@elastic/eui';
import { FlyoutTemplate } from '@kbn/flyout-template';
import { useAlertDetailsFlyoutWidth } from './use_alert_details_flyout_width';
import * as i18n from './translations';

/**
 * Groups the alert details flyout and anything opened from it into one navigation history.
 */
export const ALERT_DETAILS_FLYOUT_HISTORY_KEY = Symbol('alertingV2EpisodeDetails');

/**
 * A flyout opened on top of the alert details, such as the full runbook. It shares their history
 * group, which gives it the Back button.
 */
export interface AlertDetailsStackedFlyout {
  title: ReactNode;
  description?: ReactNode;
  body: ReactNode;
  'aria-label': string;
  'data-test-subj'?: string;
}

/** The tabs of the alert details. Classic alerts show `overview` and `metadata` (Fields). */
export type AlertDetailsTabId = 'overview' | 'timeline' | 'metadata';

/** Fixed id so the frame can tell when the stacked flyout is the one on top. */
const STACKED_FLYOUT_ID = 'alertDetailsStackedFlyout';

interface AlertDetailsFrameContextValue {
  openStackedFlyout: (flyout: AlertDetailsStackedFlyout) => void;
  /** The tab the user picked. It lives in the frame, so it holds while the shown alert changes. */
  selectedTabId: AlertDetailsTabId;
  setSelectedTabId: (tabId: AlertDetailsTabId) => void;
}

const AlertDetailsFrameContext = createContext<AlertDetailsFrameContextValue | null>(null);

/** Opens flyouts on top of the alert details from content rendered inside `AlertDetailsFrame`. */
export const useAlertDetailsFrame = (): AlertDetailsFrameContextValue => {
  const value = useContext(AlertDetailsFrameContext);
  if (!value) {
    throw new Error('useAlertDetailsFrame must be used inside an AlertDetailsFrame');
  }
  return value;
};

export interface AlertDetailsFrameProps {
  /** Id of the alert the frame currently shows. A change closes the stacked flyout. */
  alertId: string;
  onClose: () => void;
  /** The EUI history group that the flyout joins. The default is `ALERT_DETAILS_FLYOUT_HISTORY_KEY`. */
  historyKey?: symbol;
  pagination?: EuiFlyoutMenuPagination;
  'data-test-subj'?: string;
  children: ReactNode;
}

/**
 * The flyout shell shared by the Universal and Classic alert details. It stays mounted while the
 * details declared inside it change, so moving between alerts of either kind keeps one flyout open.
 */
export const AlertDetailsFrame = ({
  alertId,
  onClose,
  historyKey = ALERT_DETAILS_FLYOUT_HISTORY_KEY,
  pagination,
  'data-test-subj': dataTestSubj,
  children,
}: AlertDetailsFrameProps) => {
  const initialWidth = useAlertDetailsFlyoutWidth();
  const [stackedFlyout, setStackedFlyout] = useState<AlertDetailsStackedFlyout>();
  const closeStackedFlyout = useCallback(() => setStackedFlyout(undefined), []);
  const [selectedTabId, setSelectedTabId] = useState<AlertDetailsTabId>('overview');
  const contextValue = useMemo(
    () => ({ openStackedFlyout: setStackedFlyout, selectedTabId, setSelectedTabId }),
    [selectedTabId]
  );

  /*
   * The stacked flyout holds the content of the alert it was opened from. When the shown alert
   * changes, EUI's `goBack` closes it from the top of the history and returns to the details. Its
   * `onClose` then clears the state. Unmounting it directly would make EUI close the whole group.
   */
  useEffect(() => {
    const store = getFlyoutManagerStore();
    const { sessions } = store.getState();
    if (sessions.at(-1)?.mainFlyoutId === STACKED_FLYOUT_ID) {
      store.goBack();
    }
  }, [alertId]);

  return (
    <AlertDetailsFrameContext.Provider value={contextValue}>
      <FlyoutTemplate.Frame
        type="overlay"
        ownFocus={false}
        resizable
        session="start"
        historyKey={historyKey}
        flyoutMenuProps={{ title: i18n.FLYOUT_ARIA_LABEL, pagination }}
        size={initialWidth}
        aria-label={i18n.FLYOUT_ARIA_LABEL}
        data-test-subj={dataTestSubj}
        onClose={onClose}
      >
        {children}
      </FlyoutTemplate.Frame>
      {/*
       * Rendered outside the frame: the table stays clickable behind it, so a row click can swap
       * the details while it is open. Inside the frame, that swap would unmount it while EUI still
       * has it registered, and EUI would close the whole history group, details included.
       */}
      {stackedFlyout && (
        <FlyoutTemplate
          id={STACKED_FLYOUT_ID}
          type="overlay"
          ownFocus={false}
          resizable
          session="start"
          historyKey={historyKey}
          size={initialWidth}
          aria-label={stackedFlyout['aria-label']}
          data-test-subj={stackedFlyout['data-test-subj']}
          onClose={closeStackedFlyout}
        >
          <FlyoutTemplate.Header
            title={stackedFlyout.title}
            description={stackedFlyout.description}
          />
          <FlyoutTemplate.Body>{stackedFlyout.body}</FlyoutTemplate.Body>
        </FlyoutTemplate>
      )}
    </AlertDetailsFrameContext.Provider>
  );
};
