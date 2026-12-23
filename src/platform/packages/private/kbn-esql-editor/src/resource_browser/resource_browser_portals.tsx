/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { createPortal } from 'react-dom';
import type { monaco } from '@kbn/code-editor';
import type { ESQLRegistrySolutionId } from '@kbn/esql-types';
import { DataSourceBrowser, FieldsBrowser } from '@kbn/esql-resource-browser';
import type { useDataSourceBrowser } from './use_data_source_browser';
import type { useFieldsBrowser } from './use_fields_browser';

interface ResourceBrowserPortalsProps {
  dataSourceBrowser: ReturnType<typeof useDataSourceBrowser>;
  fieldsBrowser: ReturnType<typeof useFieldsBrowser>;
  activeSolutionId: ESQLRegistrySolutionId;
  editorRef: React.MutableRefObject<monaco.editor.IStandaloneCodeEditor | undefined>;
  suppressSuggestionsRef: React.MutableRefObject<boolean>;
}

/** The data source and fields browsers, rendered in the document body next to the editor. */
export const ResourceBrowserPortals = ({
  dataSourceBrowser,
  fieldsBrowser,
  activeSolutionId,
  editorRef,
  suppressSuggestionsRef,
}: ResourceBrowserPortalsProps) => {
  const focusEditor = () => editorRef.current?.focus();

  return (
    <>
      {createPortal(
        <DataSourceBrowser
          isOpen={dataSourceBrowser.isDataSourceBrowserOpen}
          isTimeseries={dataSourceBrowser.isTimeseries}
          getSources={dataSourceBrowser.getSources}
          getTimeseriesIndices={dataSourceBrowser.getTimeseriesIndices}
          selectedSources={dataSourceBrowser.selectedSources}
          position={dataSourceBrowser.browserPopoverPosition}
          onSelect={dataSourceBrowser.handleDataSourceBrowserSelect}
          onClose={() => {
            dataSourceBrowser.setIsDataSourceBrowserOpen(false);
            suppressSuggestionsRef.current = true;
          }}
          onCloseComplete={focusEditor}
        />,
        document.body
      )}
      {createPortal(
        <FieldsBrowser
          isOpen={fieldsBrowser.isFieldsBrowserOpen}
          preloadedFields={fieldsBrowser.preloadedFields}
          indexPattern={fieldsBrowser.indexPattern}
          fullQuery={fieldsBrowser.fullQuery}
          activeSolutionId={activeSolutionId}
          position={fieldsBrowser.browserPopoverPosition}
          onSelect={fieldsBrowser.handleFieldsBrowserSelect}
          onClose={() => {
            fieldsBrowser.setIsFieldsBrowserOpen(false);
            suppressSuggestionsRef.current = true;
          }}
          onCloseComplete={focusEditor}
        />,
        document.body
      )}
    </>
  );
};
