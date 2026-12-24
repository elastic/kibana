/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MouseEvent, ReactNode } from 'react';
import React from 'react';
import { EuiButton } from '@elastic/eui';

import { mainTranslations } from './main_i18n';

/** Pagination shared by the data sources and datasets tables. */
export const LIST_TABLE_PAGINATION = {
  pageSizeOptions: [5, 10, 20],
  initialPageSize: 10,
};

/** Toolbar button that asks to delete the selected rows of a list table. */
export function DeleteSelectedButton<TItem>({
  selectedItems,
  onDeleteSelected,
  'data-test-subj': dataTestSubj,
  'data-telemetry-id': dataTelemetryId,
}: {
  selectedItems: TItem[];
  onDeleteSelected: (items: TItem[]) => void;
  'data-test-subj': string;
  'data-telemetry-id'?: string;
}) {
  return (
    <EuiButton
      color="danger"
      data-test-subj={dataTestSubj}
      data-telemetry-id={dataTelemetryId}
      iconType="trash"
      onClick={() => onDeleteSelected(selectedItems)}
    >
      {mainTranslations.actions.deleteButtonLabel}
    </EuiButton>
  );
}

/** Toolbar button that starts adding an item to a list table, as a link when given `href`. */
export function CreateButton({
  href,
  onClick,
  children,
  'data-test-subj': dataTestSubj,
  'data-telemetry-id': dataTelemetryId,
}: {
  href?: string;
  onClick: (event: MouseEvent) => void;
  children: ReactNode;
  'data-test-subj': string;
  'data-telemetry-id': string;
}) {
  return (
    <EuiButton
      fill
      color="primary"
      href={href}
      onClick={onClick}
      data-test-subj={dataTestSubj}
      data-telemetry-id={dataTelemetryId}
    >
      {children}
    </EuiButton>
  );
}
