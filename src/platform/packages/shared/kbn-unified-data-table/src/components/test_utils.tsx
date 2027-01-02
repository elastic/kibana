/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { screen } from '@testing-library/react';
import { buildDataTableRecord } from '@kbn/discover-utils';
import { buildDataViewMock, deepMockedFields, esHitsMock } from '@kbn/discover-utils/src/__mocks__';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import type { Storage } from '@kbn/kibana-utils-browser';
import { servicesMock } from '../../__mocks__/services';
import { DataLoadingState, UnifiedDataTable, type UnifiedDataTableProps } from './data_table';

export const dataViewMock = buildDataViewMock({
  fields: deepMockedFields,
  name: 'the-data-view',
  timeFieldName: '@timestamp',
});

export const getProps = (): UnifiedDataTableProps => {
  const services = servicesMock;
  services.dataViewFieldEditor.userPermissions.editIndexPattern = jest.fn().mockReturnValue(true);

  return {
    ariaLabelledBy: '',
    cellActionsMetadata: {
      someKey: 'someValue',
    },
    columns: [],
    dataView: dataViewMock,
    expandedDoc: undefined,
    loadingState: DataLoadingState.loaded,
    onFilter: jest.fn(),
    onResize: jest.fn(),
    onSetColumns: jest.fn(),
    onSort: jest.fn(),
    rows: esHitsMock.map((hit) => buildDataTableRecord(hit, dataViewMock)),
    sampleSizeState: 30,
    searchDescription: '',
    searchTitle: '',
    services: {
      fieldFormats: services.fieldFormats,
      uiSettings: services.uiSettings,
      dataViewFieldEditor: services.dataViewFieldEditor,
      toastNotifications: services.toastNotifications,
      storage: services.storage as unknown as Storage,
      data: services.data,
      theme: services.theme,
      uiActions: services.uiActions,
    },
    setExpandedDoc: jest.fn(),
    settings: {},
    showTimeCol: true,
    sort: [],
  };
};

export const DataTable = (props: Partial<UnifiedDataTableProps>) => (
  <KibanaContextProvider services={servicesMock}>
    <UnifiedDataTable {...getProps()} {...props} />
  </KibanaContextProvider>
);

export const DataTableWithI18n = (props: UnifiedDataTableProps) => (
  <IntlProvider locale="en">
    <DataTable {...props} />
  </IntlProvider>
);

export const getDisplayedDocNr = () => {
  const gridSelectionBtn = screen.queryByTestId('discoverDocTable');

  if (!gridSelectionBtn) return 0;

  const selectedNr = gridSelectionBtn.getAttribute('data-document-number');

  return Number(selectedNr);
};

export const getSelectedDocNr = () => {
  const gridSelectionBtn = screen.queryByTestId('unifiedDataTableSelectionBtn');

  if (!gridSelectionBtn) return 0;

  const selectedNr = gridSelectionBtn.getAttribute('data-selected-documents');

  return Number(selectedNr);
};
