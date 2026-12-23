/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { lazy, useCallback, useMemo, useRef } from 'react';
import type { EuiFlyoutMenuAction } from '@elastic/eui';
import { copyToClipboard } from '@elastic/eui';
import { toMountPoint } from '@kbn/react-kibana-mount';
import { FLYOUT_SESSION_KIND } from '../../common/lib/telemetry';
import { useDefaultDocumentFlyoutProperties } from '../shared/hooks/use_default_flyout_properties';
import { useOpenFlyoutTemplate } from '../shared/hooks/use_open_flyout_template';
import { buildFlyoutNavTitle } from '../shared/utils/build_flyout_nav_title';
import { useFlyoutSessionContext } from '../session_context';
import type { MainFlyoutSession } from '../session_context';
import { useKibana } from '../../common/lib/kibana';
import { cancelDetonationJob, startDetonationJob } from './detonation_jobs';
import { DETONATION_COMPLETE_TITLE, DetonationCompleteToastContent } from './submitted_toast';
import { COPY_LINK_TO_DETONATION, DETONATION_REPORT_TITLE, LINK_COPIED } from './translations';
import type { DetonationFlyoutStatus } from './main';

// Lazy-loaded so the report only loads when the flyout is opened.
const DetonationReport = lazy(() =>
  import('./main').then((m) => ({ default: m.DetonationReport }))
);

export const DETONATION_COPY_LINK_TEST_ID = 'detonationReportCopyLink';

export interface OpenDetonationFlyoutParams {
  /** Show the existing report straight away, without the "Detonating" step. */
  skipDetonation?: boolean;
  /** Status of the detonation to show: loader, queued, error or the report (default). */
  status?: DetonationFlyoutStatus;
  /** Name of the file, shown while the detonation is queued, running or failed. */
  fileName?: string;
  /** Show a "Generate" prompt instead of the AI summary. */
  noAiSummary?: boolean;
}

export interface DetonationFlyoutApi {
  /**
   * Opens the detonation report flyout as a new, top-level flyout (fresh session). Use this from
   * outside any flyout, e.g. the Detonate page.
   */
  openDetonationFlyout: (params?: OpenDetonationFlyoutParams) => void;
  /**
   * Opens the detonation report flyout as a child of the currently open flyout (nested in its
   * history stack, so the back button returns to it). Prototype: not persisted in the URL.
   */
  openDetonationFlyoutAsChild: (params?: OpenDetonationFlyoutParams) => void;
}

/**
 * Developer-facing API to open the detonation report flyout (prototype with fake data).
 * Must be used within the Security Solution app shell (Redux store + router + Kibana services).
 */
export const useDetonationFlyoutApi = (): DetonationFlyoutApi => {
  const { historyKey, session: sessionMode } = useFlyoutSessionContext();
  const defaultDocumentFlyoutProperties = useDefaultDocumentFlyoutProperties();
  const openFlyoutTemplate = useOpenFlyoutTemplate();
  const kibanaServices = useKibana().services;
  const openDetonationFlyoutRef = useRef<(params?: OpenDetonationFlyoutParams) => void>();

  // When a detonation finishes, tell the user with a toast whose button opens the report. This
  // runs even if the flyout that started the detonation was closed in the meantime.
  const startJob = useCallback(
    (skipDetonation: boolean): string | undefined => {
      if (skipDetonation) {
        return undefined;
      }
      return startDetonationJob(() => {
        const { notifications } = kibanaServices;
        const toast = notifications.toasts.addSuccess({
          title: DETONATION_COMPLETE_TITLE,
          text: toMountPoint(
            <DetonationCompleteToastContent
              onView={() => {
                notifications.toasts.remove(toast);
                openDetonationFlyoutRef.current?.({ skipDetonation: true });
              }}
            />,
            kibanaServices
          ),
          toastLifeTimeMs: 30000,
        });
      });
    },
    [kibanaServices]
  );

  // Opens the report flyout with the flyout content framework. It is a child of the open flyout
  // (nested in its history stack) when `session` is `inherit`.
  const openReportFlyout = useCallback(
    (
      {
        skipDetonation = false,
        noAiSummary = false,
        status,
        fileName,
      }: OpenDetonationFlyoutParams = {},
      session: MainFlyoutSession,
      title: string
    ) => {
      const { maxWidth, minWidth, ownFocus, resizable, size } = defaultDocumentFlyoutProperties;
      const { notifications } = kibanaServices;
      const jobId = startJob(skipDetonation);

      // "Copy link to Detonation" sits in the flyout menu, next to the close button. Only a flyout
      // that opens on the report has a link worth copying, not one that opens on the loader.
      const opensOnReport = skipDetonation || status === 'complete';
      const trailingActions: EuiFlyoutMenuAction[] = opensOnReport
        ? [
            {
              iconType: 'link',
              'aria-label': COPY_LINK_TO_DETONATION,
              toolTipContent: COPY_LINK_TO_DETONATION,
              onClick: () => {
                copyToClipboard(window.location.href);
                notifications.toasts.addSuccess(LINK_COPIED);
              },
              'data-test-subj': DETONATION_COPY_LINK_TEST_ID,
            },
          ]
        : [];

      const flyoutRef: { current?: { close: () => void } } = {};
      flyoutRef.current = openFlyoutTemplate(
        ({ onClose }) => (
          <DetonationReport
            skipDetonation={skipDetonation}
            status={status}
            fileName={fileName}
            noAiSummary={noAiSummary}
            jobId={jobId}
            onClose={onClose}
            onCancel={() => {
              cancelDetonationJob(jobId);
              flyoutRef.current?.close();
            }}
          />
        ),
        {
          maxWidth,
          minWidth,
          ownFocus,
          resizable,
          size,
          historyKey,
          flyoutMenuProps: { title, trailingActions },
        },
        session
      );
    },
    [openFlyoutTemplate, defaultDocumentFlyoutProperties, historyKey, kibanaServices, startJob]
  );

  const openDetonationFlyoutAsChild = useCallback(
    (params: OpenDetonationFlyoutParams = {}) =>
      openReportFlyout(
        params,
        FLYOUT_SESSION_KIND.INHERIT,
        buildFlyoutNavTitle(DETONATION_REPORT_TITLE)
      ),
    [openReportFlyout]
  );

  const openDetonationFlyout = useCallback(
    (params: OpenDetonationFlyoutParams = {}) =>
      openReportFlyout(params, sessionMode, DETONATION_REPORT_TITLE),
    [openReportFlyout, sessionMode]
  );
  openDetonationFlyoutRef.current = openDetonationFlyout;

  return useMemo(
    () => ({ openDetonationFlyout, openDetonationFlyoutAsChild }),
    [openDetonationFlyout, openDetonationFlyoutAsChild]
  );
};
