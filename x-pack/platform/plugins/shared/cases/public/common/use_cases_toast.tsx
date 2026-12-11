/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ErrorToastOptions, ToastInputFields, ToastOptions } from '@kbn/core/public';
import { useMemo } from 'react';
import { toMountPoint } from '@kbn/react-kibana-mount';
import { isValidOwner } from '../../common/utils/owner';
import type { CaseUI } from '../../common';
import { useKibana, useToasts } from './lib/kibana';
import { generateCaseViewPath } from './navigation';
import type { CaseAttachmentsWithoutOwner, ServerError } from '../types';
import {
  CASE_ALERT_OBSERVABLES_LIMIT_TEXT,
  CASE_ALERT_SYNC_AND_OBSERVABLES_LIMIT_TEXT,
  CASE_ALERT_SUCCESS_SYNC_TEXT,
  CASE_ALERT_SUCCESS_OBSERVABLES_TEXT,
  CASE_ALERT_SUCCESS_SYNC_AND_EXTRACT_TEXT,
  CASE_ALERT_SUCCESS_TOAST,
  CASE_SUCCESS_TOAST,
  VIEW_CASE,
} from './translations';
import { OWNER_INFO } from '../../common/constants';
import { useApplication } from './lib/kibana/use_application';
import { isAlertAttachmentType } from '../../common/utils/attachments';
import {
  getTotalObservables,
  isAtObservablesLimit,
  useObservablesLimit,
} from '../components/observables/observables_limit';

function getAlertsCount(attachments: CaseAttachmentsWithoutOwner): number {
  return attachments.reduce((alertsCount, attachment) => {
    if (!isAlertAttachmentType(attachment.type)) {
      return alertsCount;
    }
    if ('attachmentId' in attachment) {
      return (
        alertsCount + (Array.isArray(attachment.attachmentId) ? attachment.attachmentId.length : 1)
      );
    }
    return alertsCount;
  }, 0);
}

function getToastTitle({
  theCase,
  title,
  attachments,
}: {
  theCase: CaseUI;
  title?: string;
  attachments?: CaseAttachmentsWithoutOwner;
}): string {
  if (title !== undefined) {
    return title;
  }
  if (attachments !== undefined) {
    const alertsCount = getAlertsCount(attachments);
    if (alertsCount > 0) {
      return CASE_ALERT_SUCCESS_TOAST(theCase.title, alertsCount);
    }
  }
  return CASE_SUCCESS_TOAST(theCase.title);
}

/**
 * The toast text, and whether it says that no observables were added from the alerts. Alerts
 * attached to a case already at its observables limit add none, though extraction is on. A
 * caller's own text is kept, followed by that sentence.
 */
function getToastContent({
  theCase,
  content,
  attachments,
  observablesLimit,
}: {
  theCase: CaseUI;
  content?: string;
  attachments?: CaseAttachmentsWithoutOwner;
  observablesLimit: number;
}): { text?: string; isObservablesLimitReached: boolean } {
  const hasAlerts = attachments?.some(({ type }) => isAlertAttachmentType(type)) ?? false;
  const { syncAlerts, extractObservables } = theCase.settings;
  const isObservablesLimitReached =
    hasAlerts &&
    Boolean(extractObservables) &&
    isAtObservablesLimit(getTotalObservables(theCase), observablesLimit);

  if (content !== undefined) {
    return {
      text: isObservablesLimitReached
        ? `${content} ${CASE_ALERT_OBSERVABLES_LIMIT_TEXT(observablesLimit)}`
        : content,
      isObservablesLimitReached,
    };
  }

  if (isObservablesLimitReached) {
    return {
      text: syncAlerts
        ? CASE_ALERT_SYNC_AND_OBSERVABLES_LIMIT_TEXT(observablesLimit)
        : CASE_ALERT_OBSERVABLES_LIMIT_TEXT(observablesLimit),
      isObservablesLimitReached,
    };
  }

  let toastContent;
  if (hasAlerts) {
    if (syncAlerts && extractObservables) {
      toastContent = CASE_ALERT_SUCCESS_SYNC_AND_EXTRACT_TEXT;
    } else if (syncAlerts) {
      toastContent = CASE_ALERT_SUCCESS_SYNC_TEXT;
    } else if (extractObservables) {
      toastContent = CASE_ALERT_SUCCESS_OBSERVABLES_TEXT;
    }
  }

  return { text: toastContent, isObservablesLimitReached };
}

const isServerError = (error: Error | ServerError): error is ServerError =>
  Object.hasOwn(error, 'body');

const getError = (error: Error | ServerError): Error => {
  if (isServerError(error)) {
    return new Error(error.body?.message);
  }

  return error;
};

const getErrorMessage = (error: Error | ServerError): string => {
  if (isServerError(error)) {
    return error.body?.message ?? '';
  }

  return error.message;
};

export const useCasesToast = () => {
  const { appId } = useApplication();
  const services = useKibana().services;
  const { getUrlForApp, navigateToUrl } = services.application;

  const toasts = useToasts();
  const observablesLimit = useObservablesLimit();

  return useMemo(
    () => ({
      showSuccessAttach: ({
        theCase,
        attachments,
        title,
        content,
      }: {
        theCase: CaseUI;
        attachments?: CaseAttachmentsWithoutOwner;
        title?: string;
        content?: string;
      }) => {
        const appIdToNavigateTo = isValidOwner(theCase.owner)
          ? OWNER_INFO[theCase.owner].appId
          : appId;

        const url =
          appIdToNavigateTo != null
            ? getUrlForApp(appIdToNavigateTo, {
                deepLinkId: 'cases',
                path: generateCaseViewPath({ detailName: theCase.id }),
              })
            : null;

        const onViewCaseClick = () => {
          if (url) {
            navigateToUrl(url);
          }
        };

        const renderTitle = getToastTitle({ theCase, title, attachments });
        const { text: renderContent, isObservablesLimitReached } = getToastContent({
          theCase,
          content,
          attachments,
          observablesLimit,
        });
        const toast: ToastInputFields = {
          'data-test-subj': isObservablesLimitReached
            ? 'cases-toast-warning-attach'
            : 'cases-toast-success-attach',
          title: renderTitle,
          text: renderContent,
          ...(url != null
            ? {
                actionProps: {
                  primary: {
                    onClick: onViewCaseClick,
                    'data-test-subj': 'toaster-content-case-view-link',
                    children: VIEW_CASE,
                  },
                },
              }
            : {}),
        };

        // The attach succeeded, but a warning says that the extraction the case asks for added nothing.
        return isObservablesLimitReached ? toasts.addWarning(toast) : toasts.addSuccess(toast);
      },
      showErrorToast: (error: Error | ServerError, opts?: ErrorToastOptions) => {
        if (error.name !== 'AbortError') {
          toasts.addError(getError(error), { title: getErrorMessage(error), ...opts });
        }
      },
      showSuccessToast: (
        title: string,
        text?: ToastInputFields['text'],
        actionProps?: ToastInputFields['actionProps']
      ) => {
        toasts.addSuccess({ title, text, actionProps, className: 'eui-textBreakWord' });
      },
      showWarningToast: (title: string, text?: string) => {
        toasts.addWarning({ title, text, className: 'eui-textBreakWord' });
      },
      showDangerToast: (title: string, text?: React.ReactNode) => {
        // Rich (non-string) content must be rendered via a mount point.
        const mountedText =
          text != null && typeof text !== 'string'
            ? toMountPoint(text, services.rendering)
            : (text ?? undefined);
        toasts.addDanger({ title, text: mountedText, className: 'eui-textBreakWord' });
      },
      showInfoToast: (
        title: string,
        text?: string,
        actionProps?: ToastInputFields['actionProps'],
        options?: ToastOptions
      ) => {
        return toasts.addInfo(
          {
            title,
            text,
            actionProps,
            className: 'eui-textBreakWord',
          },
          options
        );
      },
    }),
    [appId, getUrlForApp, navigateToUrl, toasts, services.rendering, observablesLimit]
  );
};
