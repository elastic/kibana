/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RefObject } from 'react';
import { useCallback, useEffect, useRef } from 'react';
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
import { getTelemetryFieldName } from '../utils/get_telemetry_field_name';
import { reportOncePerDocument } from '../utils/report_once_per_document';

const IMAGE_FORMAT_ID = 'image';

/**
 * URL formatters can render an image or audio, so their type is reported instead of url.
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
  onRendered: () => void;
  onRenderError: () => void;
  onImageLoadError: () => void;
  linkContainerRef: RefObject<HTMLSpanElement>;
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
  const telemetryFieldName = getTelemetryFieldName(fieldName);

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
          fieldName: telemetryFieldName,
          formatId,
          reason,
        })
      ),
    [formatId, reportOnce, tabId, telemetry, telemetryFieldName]
  );

  useEffect(() => {
    if (isValid) {
      return;
    }
    reportFallback(
      format.kind === 'blocked'
        ? FLYOUT_FORMATTED_FIELD_FALLBACK_REASON.BLOCKED_FORMATTER
        : FLYOUT_FORMATTED_FIELD_FALLBACK_REASON.INVALID_VALUE
    );
  }, [format.kind, isValid, reportFallback]);

  const onRendered = useCallback(
    () =>
      reportOnce('rendered', () =>
        telemetry?.reportEvent(FlyoutV2EventTypes.FormattedFieldRendered, {
          flyoutType: FLYOUT_TYPE.DOCUMENT,
          tabId,
          fieldName: telemetryFieldName,
          formatId,
        })
      ),
    [formatId, reportOnce, tabId, telemetry, telemetryFieldName]
  );

  const onRenderError = useCallback(
    () => reportFallback(FLYOUT_FORMATTED_FIELD_FALLBACK_REASON.RENDER_ERROR),
    [reportFallback]
  );

  const onImageLoadError = useCallback(
    () => reportFallback(FLYOUT_FORMATTED_FIELD_FALLBACK_REASON.INVALID_VALUE),
    [reportFallback]
  );

  // URL formatter links have no click handler, so clicks on links inside the value are caught here.
  // Reruns with isValid because the container only mounts for valid values.
  const linkContainerRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const container = linkContainerRef.current;
    if (!container) {
      return;
    }
    const onClick = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest('a') : null;
      if (link && container.contains(link)) {
        telemetry?.reportEvent(FlyoutV2EventTypes.FormattedLinkClicked, {
          flyoutType: FLYOUT_TYPE.DOCUMENT,
          tabId,
          fieldName: telemetryFieldName,
        });
      }
    };
    container.addEventListener('click', onClick);
    return () => container.removeEventListener('click', onClick);
  }, [isValid, tabId, telemetry, telemetryFieldName]);

  return { onRendered, onRenderError, onImageLoadError, linkContainerRef };
};
