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
import { BehaviorSubject } from 'rxjs';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { coreMock } from '@kbn/core/public/mocks';
import type { Column } from '@kbn/data-source';
import { EsqlSource } from '@kbn/data-source';
import { OverflowMenu } from './overflow_menu';
import { HELP_PANEL_ID } from './menu_constants';

jest.mock('@kbn/data-source', () => ({
  ...jest.requireActual('@kbn/data-source'),
  EsqlSource: { create: jest.fn() },
}));

jest.mock('@kbn/esql-utils', () => ({
  ...jest.requireActual('@kbn/esql-utils'),
  getEditorExtensions: jest
    .fn()
    .mockResolvedValue({ recommendedQueries: [], recommendedFields: [] }),
}));

const mockEditorActions = {
  currentQuery: 'FROM logstash-*',
  submitEsqlQuery: jest.fn(),
};

jest.mock('../editor_actions/context', () => ({
  useEsqlEditorActions: () => mockEditorActions,
}));

const startMock = coreMock.createStart();
startMock.chrome.getActiveSolutionNavId$.mockReturnValue(new BehaviorSubject('oblt'));

const services = {
  esql: { getLicense: async () => ({ isActive: true, hasAtLeast: () => true }) },
  core: startMock,
  data: { dataViews: {} },
};

const logstashSource = {
  title: 'logstash-*',
  timeFieldName: '@timestamp',
  getColumns: () =>
    [
      { name: '@timestamp', type: 'date', esType: 'date', source: 'index' },
      { name: 'message', type: 'string', esType: 'text', source: 'index' },
    ] as Column[],
} as unknown as EsqlSource;

describe('OverflowMenu', () => {
  const onStar = jest.fn();
  const onDisabled = jest.fn();
  const onOpenDocs = jest.fn();

  const renderMenu = async (props: Partial<React.ComponentProps<typeof OverflowMenu>> = {}) => {
    (EsqlSource.create as jest.Mock).mockResolvedValue(logstashSource);
    await act(async () => {
      render(
        <KibanaContextProvider services={services as any}>
          <OverflowMenu
            items={[
              { name: 'Star', onClick: onStar, 'data-test-subj': 'star-item' },
              {
                name: 'Disabled',
                disabled: true,
                onClick: onDisabled,
                'data-test-subj': 'off-item',
              },
              { name: 'Help', panel: HELP_PANEL_ID, 'data-test-subj': 'help-item' },
            ]}
            onOpenDocs={onOpenDocs}
            {...props}
          />
        </KibanaContextProvider>
      );
    });
  };

  const openMenu = () => fireEvent.click(screen.getByTestId('ESQLEditor-more-actions'));

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('keeps the menu closed until the ellipsis button is clicked', async () => {
    await renderMenu();
    expect(screen.queryByTestId('star-item')).not.toBeInTheDocument();

    openMenu();

    expect(await screen.findByTestId('star-item')).toBeInTheDocument();
  });

  it('tells assistive technology that the button opens a menu and whether it is open', async () => {
    await renderMenu();
    const button = screen.getByTestId('ESQLEditor-more-actions');
    expect(button).toHaveAttribute('aria-haspopup', 'dialog');
    expect(button).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(button);
    await screen.findByTestId('star-item');
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('dialog')).toBe(screen.getByTestId('ESQLEditor-more-actions-panel'));

    fireEvent.click(button);
    await waitFor(() => expect(button).toHaveAttribute('aria-expanded', 'false'));
  });

  it('runs an item handler and closes the menu', async () => {
    await renderMenu();
    openMenu();

    fireEvent.click(await screen.findByTestId('star-item'));

    expect(onStar).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByTestId('star-item')).not.toBeInTheDocument());
  });

  it('does not run the handler of a disabled item', async () => {
    await renderMenu();
    openMenu();

    fireEvent.click(await screen.findByTestId('off-item'));

    expect(onDisabled).not.toHaveBeenCalled();
    expect(screen.getByTestId('star-item')).toBeInTheDocument();
  });

  it('does not derive recommended queries until help is entered', async () => {
    await renderMenu();
    openMenu();
    await screen.findByTestId('star-item');
    expect(EsqlSource.create).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('help-item'));

    await waitFor(() => expect(EsqlSource.create).toHaveBeenCalledTimes(1));
  });

  it('nests help in the same menu and opens the docs from it', async () => {
    await renderMenu();
    openMenu();
    fireEvent.click(await screen.findByTestId('help-item'));

    fireEvent.click(await screen.findByTestId('esql-quick-reference'));

    expect(onOpenDocs).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(screen.queryByTestId('esql-quick-reference')).not.toBeInTheDocument()
    );
  });

  it('submits a recommended query from the nested help menu and closes the menu', async () => {
    await renderMenu();
    openMenu();
    fireEvent.click(await screen.findByTestId('help-item'));
    fireEvent.click(await screen.findByTestId('esql-recommended-queries'));

    fireEvent.click(await screen.findByText('Identify patterns'));

    expect(mockEditorActions.submitEsqlQuery).toHaveBeenCalledWith(
      expect.stringContaining('FROM logstash-*')
    );
    await waitFor(() => expect(screen.queryByText('Identify patterns')).not.toBeInTheDocument());
  });

  it('goes back one level at a time from the recommended queries', async () => {
    await renderMenu();
    openMenu();
    fireEvent.click(await screen.findByTestId('help-item'));
    fireEvent.click(await screen.findByTestId('esql-recommended-queries'));

    fireEvent.click(await screen.findByTestId('contextMenuPanelTitleButton'));
    expect(await screen.findByTestId('esql-quick-reference')).toBeInTheDocument();

    fireEvent.click(await screen.findByTestId('contextMenuPanelTitleButton'));
    expect(await screen.findByTestId('star-item')).toBeInTheDocument();
  });

  it('does not derive recommended queries when they are hidden', async () => {
    await renderMenu({ hideRecommendedQueries: true });
    openMenu();
    fireEvent.click(await screen.findByTestId('help-item'));

    expect(await screen.findByTestId('esql-quick-reference')).toBeInTheDocument();
    expect(EsqlSource.create).not.toHaveBeenCalled();
    expect(screen.queryByTestId('esql-recommended-queries')).not.toBeInTheDocument();
  });
});
