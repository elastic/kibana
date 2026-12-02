/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import React from 'react';
import '@testing-library/jest-dom';
import { act, render, screen } from '@testing-library/react';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { coreMock } from '@kbn/core/public/mocks';
import { EditorFooter } from '.';
import { EsqlEditorActionsProvider } from '../editor_actions_context';
import { EsqlEditorActionsRegister } from '../editor_actions_register';

jest.mock('./history_starred_queries', () => ({
  HistoryAndStarredQueriesTabs: () => null,
}));

jest.mock('../editor_menu/help_popover', () => ({
  HelpPopover: () => null,
  useMenuPopoverStyles: () => '',
  useHelpMenuPanels: () => [],
}));

const services = { core: coreMock.createStart(), docLinks: {}, data: { dataViews: {} } };

const renderFooter = async (props: Partial<React.ComponentProps<typeof EditorFooter>> = {}) =>
  act(async () => {
    render(
      <KibanaContextProvider services={services as any}>
        <EsqlEditorActionsProvider>
          <EsqlEditorActionsRegister />
          <EditorFooter
            styles={{ bottomContainer: {}, historyContainer: {} }}
            onErrorClick={jest.fn()}
            onUpdateAndSubmitQuery={jest.fn()}
            onPrettifyQuery={jest.fn()}
            isHistoryOpen={false}
            setIsHistoryOpen={jest.fn()}
            isLanguageComponentOpen={false}
            setIsLanguageComponentOpen={jest.fn()}
            measuredContainerWidth={400}
            resizableContainerHeight={200}
            starredQueriesService={null}
            {...props}
          />
        </EsqlEditorActionsProvider>
      </KibanaContextProvider>
    );
  });

describe('EditorFooter', () => {
  it('collapses the menu actions under the ellipsis button when asked to', async () => {
    await renderFooter({ collapseMenuActions: true });

    expect(await screen.findByTestId('ESQLEditor-more-actions')).toBeInTheDocument();
    expect(screen.queryByTestId('ESQLEditor-toggle-query-history-icon')).not.toBeInTheDocument();
  });

  it('keeps every menu action inline by default', async () => {
    await renderFooter();

    expect(screen.getByTestId('ESQLEditor-toggle-query-history-icon')).toBeInTheDocument();
    expect(screen.queryByTestId('ESQLEditor-more-actions')).not.toBeInTheDocument();
  });
});
