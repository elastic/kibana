/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const KIBANA_PREFIX = 'kbn:';

export const buildRequestPreviewCodeContent = ({
  method,
  url,
  body,
}: {
  method: string;
  url: string;
  body?: unknown;
}): string => {
  const requestUrl = url.startsWith(KIBANA_PREFIX) ? url : `${KIBANA_PREFIX}${url}`;

  if (body === undefined || body === null) {
    return `${method} ${requestUrl}`;
  }

  return [`${method} ${requestUrl}`, JSON.stringify(body, null, 2)].join('\n');
};

interface RecalcColumnWidthsParams {
  columnId: string;
  width: number | undefined; // undefined -> reset width
  prevWidths: Record<string, number | undefined>;
  visibleColumns: string[];
}

/** Column widths after one resize. The last visible column is left without a width so the grid can fill its container. */
export const recalcColumnWidths = ({
  columnId,
  width,
  prevWidths,
  visibleColumns,
}: RecalcColumnWidthsParams): Record<string, number | undefined> => {
  const next = { ...prevWidths };
  if (width === undefined) {
    delete next[columnId];
  } else {
    next[columnId] = width;
  }

  const allExplicit = visibleColumns.every((c) => next[c] !== undefined);
  if (allExplicit) {
    delete next[visibleColumns[visibleColumns.length - 1]];
  }

  return next;
};
