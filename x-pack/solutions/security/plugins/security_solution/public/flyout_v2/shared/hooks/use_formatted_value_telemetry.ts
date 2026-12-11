/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect } from 'react';
import type { DataTableRecord } from '@kbn/discover-utils';
import { FIELD_FORMAT_IDS } from '@kbn/field-formats-plugin/common';
import { useKibana } from '../../../common/lib/kibana';
import {
  FLYOUT_FORMATTED_FIELD_FALLBACK_REASON,
  FLYOUT_TYPE,
  FlyoutV2EventTypes,
  type FlyoutFormattedFieldFallbackReason,
  type FlyoutTabId,
} from '../../../common/lib/telemetry';
import type { FlyoutFieldFormat } from '../utils/get_flyout_field_format';
import { reportOncePerDocument } from '../utils/report_once_per_document';

const IMAGE_FORMAT_ID = 'image';

/**
 * URL formatters render a link, an image or audio, so the URL type is reported instead of url.
 */
const URL_TYPE_FORMAT_IDS: Readonly<Record<string, string>> = {
  img: IMAGE_FORMAT_ID,
  audio: 'audio',
};

const getFormatId = (format: FlyoutFieldFormat): string => {
  switch (format.kind) {
    case 'trustedLink':
      return FIELD_FORMAT_IDS.URL;
    case 'image':
      return IMAGE_FORMAT_ID;
    case 'blocked':
      return format.formatId;
    default: {
      const formatId = format.formatter.type?.id ?? 'unknown';
      return formatId === FIELD_FORMAT_IDS.URL
        ? (URL_TYPE_FORMAT_IDS[format.formatter.param('type')] ?? formatId)
        : formatId;
    }
  }
};

export interface UseFormattedValueTelemetryParams {
  /**
   * Name of the field being rendered
   */
  fieldName: string;
  /**
   * How the value is rendered, as returned by getFlyoutFieldFormat
   */
  format: FlyoutFieldFormat;
  /**
   * Document the value comes from, used to report once per document
   */
  hit: DataTableRecord;
  /**
   * Tab the value is rendered in
   */
  tabId: FlyoutTabId;
  /**
   * Whether the value can be rendered with the format
   */
  isValid: boolean;
}

export interface FormattedValueTelemetry {
  onRenderError: () => void;
  onImageLoadError: () => void;
  onLinkClick: () => void;
}

/**
 * Reports formatted field telemetry once per document, tab, field and outcome.
 */
export const useFormattedValueTelemetry = ({
  fieldName,
  format,
  hit,
  tabId,
  isValid,
}: UseFormattedValueTelemetryParams): FormattedValueTelemetry => {
  const { telemetry } = useKibana().services;
  const formatId = getFormatId(format);

  // Values of a multi-value field share one event per outcome.
  const reportOnce = useCallback(
    (outcome: string, report: () => void) =>
      reportOncePerDocument(hit, [tabId, fieldName, formatId, outcome].join('|'), report),
    [fieldName, formatId, hit, tabId]
  );

  const reportFallback = useCallback(
    (reason: FlyoutFormattedFieldFallbackReason) =>
      reportOnce(reason, () =>
        telemetry?.reportEvent(FlyoutV2EventTypes.FormattedFieldFallback, {
          flyoutType: FLYOUT_TYPE.DOCUMENT,
          tabId,
          fieldName,
          formatId,
          reason,
        })
      ),
    [fieldName, formatId, reportOnce, tabId, telemetry]
  );

  useEffect(() => {
    if (isValid) {
      reportOnce('rendered', () =>
        telemetry?.reportEvent(FlyoutV2EventTypes.FormattedFieldRendered, {
          flyoutType: FLYOUT_TYPE.DOCUMENT,
          tabId,
          fieldName,
          formatId,
        })
      );
    } else if (format.kind === 'blocked') {
      reportFallback(FLYOUT_FORMATTED_FIELD_FALLBACK_REASON.BLOCKED_FORMATTER);
    } else if (format.kind !== 'trustedLink') {
      reportFallback(FLYOUT_FORMATTED_FIELD_FALLBACK_REASON.INVALID_VALUE);
    }
  }, [fieldName, format.kind, formatId, isValid, reportFallback, reportOnce, tabId, telemetry]);

  const onRenderError = useCallback(
    () => reportFallback(FLYOUT_FORMATTED_FIELD_FALLBACK_REASON.RENDER_ERROR),
    [reportFallback]
  );

  const onImageLoadError = useCallback(
    () => reportFallback(FLYOUT_FORMATTED_FIELD_FALLBACK_REASON.INVALID_VALUE),
    [reportFallback]
  );

  const onLinkClick = useCallback(
    () =>
      telemetry?.reportEvent(FlyoutV2EventTypes.FormattedLinkClicked, {
        flyoutType: FLYOUT_TYPE.DOCUMENT,
        tabId,
        fieldName,
      }),
    [fieldName, tabId, telemetry]
  );

  return { onRenderError, onImageLoadError, onLinkClick };
};
