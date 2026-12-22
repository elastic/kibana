/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import type { monaco } from '@kbn/code-editor';
import { ResourceBrowserPortals } from './resource_browser_portals';
import type { useDataSourceBrowser } from './use_data_source_browser';
import type { useFieldsBrowser } from './use_fields_browser';

// Stand-ins that expose the callbacks the portals wire up.
jest.mock('@kbn/esql-resource-browser', () => ({
  DataSourceBrowser: ({
    onClose,
    onCloseComplete,
    getSources,
    getTimeseriesIndices,
  }: {
    onClose: () => void;
    onCloseComplete: () => void;
    getSources: () => void;
    getTimeseriesIndices: () => void;
  }) => (
    <div>
      <button onClick={onClose}>close data sources</button>
      <button onClick={onCloseComplete}>data sources closed</button>
      <button onClick={getSources}>fetch data sources</button>
      <button onClick={getTimeseriesIndices}>fetch time series indices</button>
    </div>
  ),
  FieldsBrowser: ({
    onClose,
    onCloseComplete,
  }: {
    onClose: () => void;
    onCloseComplete: () => void;
  }) => (
    <div>
      <button onClick={onClose}>close fields</button>
      <button onClick={onCloseComplete}>fields closed</button>
    </div>
  ),
}));

describe('ResourceBrowserPortals', () => {
  const setup = () => {
    const setIsDataSourceBrowserOpen = jest.fn();
    const setIsFieldsBrowserOpen = jest.fn();
    const focus = jest.fn();
    const getSources = jest.fn();
    const getTimeseriesIndices = jest.fn();
    const suppressSuggestionsRef = { current: false };

    const dataSourceBrowser: ReturnType<typeof useDataSourceBrowser> = {
      isDataSourceBrowserOpen: true,
      setIsDataSourceBrowserOpen,
      browserPopoverPosition: {},
      getSources,
      getTimeseriesIndices,
      isTimeseries: false,
      selectedSources: [],
      openIndicesBrowser: jest.fn(),
      handleDataSourceBrowserSelect: jest.fn(),
    };
    const fieldsBrowser: ReturnType<typeof useFieldsBrowser> = {
      isFieldsBrowserOpen: true,
      setIsFieldsBrowserOpen,
      browserPopoverPosition: {},
      preloadedFields: [],
      indexPattern: 'logs-*',
      fullQuery: 'FROM logs-*',
      openFieldsBrowser: jest.fn(),
      handleFieldsBrowserSelect: jest.fn(),
    };

    render(
      <ResourceBrowserPortals
        dataSourceBrowser={dataSourceBrowser}
        fieldsBrowser={fieldsBrowser}
        activeSolutionId="classic"
        editorRef={{ current: { focus } as unknown as monaco.editor.IStandaloneCodeEditor }}
        suppressSuggestionsRef={suppressSuggestionsRef}
      />
    );

    return {
      setIsDataSourceBrowserOpen,
      setIsFieldsBrowserOpen,
      getSources,
      getTimeseriesIndices,
      focus,
      suppressSuggestionsRef,
    };
  };

  it('closes the data source browser and suppresses the next suggestions', () => {
    const { setIsDataSourceBrowserOpen, setIsFieldsBrowserOpen, suppressSuggestionsRef } = setup();

    fireEvent.click(screen.getByText('close data sources'));

    expect(setIsDataSourceBrowserOpen).toHaveBeenCalledWith(false);
    expect(setIsFieldsBrowserOpen).not.toHaveBeenCalled();
    expect(suppressSuggestionsRef.current).toBe(true);
  });

  it('lets the data source browser fetch the sources from the editor caches', () => {
    const { getSources, getTimeseriesIndices } = setup();

    fireEvent.click(screen.getByText('fetch data sources'));
    fireEvent.click(screen.getByText('fetch time series indices'));

    expect(getSources).toHaveBeenCalledTimes(1);
    expect(getTimeseriesIndices).toHaveBeenCalledTimes(1);
  });

  it('closes the fields browser and suppresses the next suggestions', () => {
    const { setIsDataSourceBrowserOpen, setIsFieldsBrowserOpen, suppressSuggestionsRef } = setup();

    fireEvent.click(screen.getByText('close fields'));

    expect(setIsFieldsBrowserOpen).toHaveBeenCalledWith(false);
    expect(setIsDataSourceBrowserOpen).not.toHaveBeenCalled();
    expect(suppressSuggestionsRef.current).toBe(true);
  });

  it.each(['data sources closed', 'fields closed'])(
    'gives the focus back to the editor when %s',
    (label) => {
      const { focus } = setup();

      fireEvent.click(screen.getByText(label));

      expect(focus).toHaveBeenCalledTimes(1);
    }
  );
});
