/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { ComponentProps } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MockedCodeEditor } from '@kbn/code-editor-mock';
import type { MockedMonacoEditor } from '@kbn/code-editor-mock/monaco_mock';

jest.mock('@kbn/code-editor', () => {
  const original = jest.requireActual('@kbn/code-editor');
  return {
    ...original,
    CodeEditor: (props: ComponentProps<typeof MockedMonacoEditor>) => (
      <MockedCodeEditor {...props} />
    ),
  };
});

jest.mock('../hooks/use_edit_flyout_state');
jest.mock('../services');
jest.mock('./esql_data_section', () => ({
  EsqlDataSection: ({ initialIsOpen }: { initialIsOpen?: boolean }) => (
    <div data-test-subj="mockEsqlDataSection" data-initial-open={String(Boolean(initialIsOpen))} />
  ),
}));

import { useEditFlyoutState } from '../hooks/use_edit_flyout_state';
import { getServices } from '../services';
import { EditCustomContentFlyout } from './edit_custom_content_flyout';

const mockUseEditFlyoutState = useEditFlyoutState as jest.Mock;

const mockTelemetry = {
  trackPanelSaved: jest.fn(),
  trackGenerateWithChatClicked: jest.fn(),
};

jest.mock('../telemetry', () => ({ getTelemetry: () => mockTelemetry }));

const drafts = (...texts: string[]) =>
  texts.map((text, id) => ({
    id,
    text,
    isDataLoading: false,
    esqlData: null,
    esqlDataError: null,
  }));

const baseFlyoutState = {
  // A panel with no saved query still has one blank draft to type into.
  draftQueries: drafts(''),
  canAddQuery: false,
  addQuery: jest.fn(),
  removeQuery: jest.fn(),
  setQueryText: jest.fn(),
  fetchQueryData: jest.fn(),
  draftTemplate: '',
  setDraftTemplate: jest.fn(),
  isAiAvailable: true,
  renderError: null,
  isRenderLoading: false,
  handleRender: jest.fn(),
};

const defaultProps = {
  esqlQueries: [] as string[],
  template: undefined as string | undefined,
  timeRange: undefined,
  isApproximate: false,
  projectRouting: undefined,
  query: undefined,
  filters: undefined,
  esqlVariables: undefined,
  onSave: jest.fn(),
  onClose: jest.fn(),
  onRunPreview: jest.fn(),
  onGenerateWithChat: jest.fn(),
};

beforeEach(() => {
  jest.clearAllMocks();
  mockUseEditFlyoutState.mockReturnValue(baseFlyoutState);
  (getServices as jest.Mock).mockReturnValue({
    core: {
      docLinks: { links: { visualize: { customPanels: 'https://docs.example/custom-panels' } } },
    },
  });
});

describe('EditCustomContentFlyout', () => {
  const templateToggle = () =>
    within(screen.getByTestId('customContentTemplateSection')).getByRole('button', {
      name: /Template \(HTML\)/,
    });

  it('starts with both sections open when the panel has no query and no template', () => {
    render(<EditCustomContentFlyout {...defaultProps} />);
    expect(templateToggle()).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('mockEsqlDataSection')).toHaveAttribute('data-initial-open', 'true');
  });

  it('starts with only the template open when the panel has a template and no query', () => {
    mockUseEditFlyoutState.mockReturnValue({
      ...baseFlyoutState,
      draftTemplate: '<p>hi</p>',
    });
    render(<EditCustomContentFlyout {...defaultProps} template="<p>hi</p>" />);
    expect(templateToggle()).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('mockEsqlDataSection')).toHaveAttribute('data-initial-open', 'false');
  });

  it('starts with the template section collapsed when a query exists', () => {
    mockUseEditFlyoutState.mockReturnValue({
      ...baseFlyoutState,
      draftQueries: drafts('FROM logs'),
    });
    render(<EditCustomContentFlyout {...defaultProps} esqlQueries={['FROM logs']} />);
    expect(templateToggle()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByTestId('mockEsqlDataSection')).toHaveAttribute('data-initial-open', 'true');
  });

  describe('Apply and close', () => {
    it('is disabled when nothing has been edited', () => {
      mockUseEditFlyoutState.mockReturnValue({
        ...baseFlyoutState,
        draftQueries: drafts('FROM logs'),
        draftTemplate: '<p>hi</p>',
      });
      render(
        <EditCustomContentFlyout
          {...defaultProps}
          esqlQueries={['FROM logs']}
          template="<p>hi</p>"
        />
      );
      expect(screen.getByRole('button', { name: 'Apply and close' })).toBeDisabled();
    });

    it('is enabled when the query differs from the saved value', () => {
      mockUseEditFlyoutState.mockReturnValue({
        ...baseFlyoutState,
        draftQueries: drafts('FROM other'),
      });
      render(<EditCustomContentFlyout {...defaultProps} esqlQueries={['FROM logs']} />);
      expect(screen.getByRole('button', { name: 'Apply and close' })).not.toBeDisabled();
    });

    it('is enabled when the template differs from the saved value', () => {
      mockUseEditFlyoutState.mockReturnValue({
        ...baseFlyoutState,
        draftTemplate: '<p>edited</p>',
      });
      render(<EditCustomContentFlyout {...defaultProps} template="<p>hi</p>" />);
      expect(screen.getByRole('button', { name: 'Apply and close' })).not.toBeDisabled();
    });

    it('calls onSave with the draft values', async () => {
      const onSave = jest.fn();
      const onClose = jest.fn();
      mockUseEditFlyoutState.mockReturnValue({
        ...baseFlyoutState,
        draftQueries: drafts('FROM logs'),
        draftTemplate: '<div></div>',
      });
      render(<EditCustomContentFlyout {...defaultProps} onSave={onSave} onClose={onClose} />);

      await userEvent.click(screen.getByRole('button', { name: 'Apply and close' }));

      expect(onSave).toHaveBeenCalledWith(['FROM logs'], '<div></div>');
      expect(onClose).not.toHaveBeenCalled();
      expect(mockTelemetry.trackPanelSaved).toHaveBeenCalledWith({
        isNewPanel: false,
        hasTemplate: true,
        hasEsqlQuery: true,
        esqlQueryCount: 1,
        templateSizeBytes: '<div></div>'.length,
      });
    });

    it('saves a template of only whitespace as no template', async () => {
      const onSave = jest.fn();
      mockUseEditFlyoutState.mockReturnValue({
        ...baseFlyoutState,
        draftQueries: drafts('FROM logs'),
        draftTemplate: '  \n\t ',
      });
      render(<EditCustomContentFlyout {...defaultProps} onSave={onSave} />);

      await userEvent.click(screen.getByRole('button', { name: 'Apply and close' }));

      expect(onSave).toHaveBeenCalledWith(['FROM logs'], undefined);
      expect(mockTelemetry.trackPanelSaved).toHaveBeenCalledWith(
        expect.objectContaining({ hasTemplate: false, templateSizeBytes: 0 })
      );
    });

    it('is disabled on a panel saved with a template of only whitespace, when nothing was edited', () => {
      mockUseEditFlyoutState.mockReturnValue({ ...baseFlyoutState, draftTemplate: ' \n ' });
      render(<EditCustomContentFlyout {...defaultProps} template={' \n '} />);
      expect(screen.getByRole('button', { name: 'Apply and close' })).toBeDisabled();
    });

    it('is disabled when the only edit is whitespace in a panel with no template', () => {
      mockUseEditFlyoutState.mockReturnValue({ ...baseFlyoutState, draftTemplate: '   ' });
      render(<EditCustomContentFlyout {...defaultProps} />);
      expect(screen.getByRole('button', { name: 'Apply and close' })).toBeDisabled();
    });
  });

  it('reports how many queries a panel is saved with', async () => {
    mockUseEditFlyoutState.mockReturnValue({
      ...baseFlyoutState,
      draftQueries: drafts('FROM logs', 'FROM metrics'),
      draftTemplate: '<div></div>',
    });
    render(<EditCustomContentFlyout {...defaultProps} />);

    await userEvent.click(screen.getByRole('button', { name: 'Apply and close' }));

    expect(mockTelemetry.trackPanelSaved).toHaveBeenCalledWith(
      expect.objectContaining({ hasEsqlQuery: true, esqlQueryCount: 2 })
    );
  });

  it('is enabled when a query is added or removed, even if the first is unchanged', () => {
    mockUseEditFlyoutState.mockReturnValue({
      ...baseFlyoutState,
      draftQueries: drafts('FROM logs', 'FROM metrics'),
    });
    render(<EditCustomContentFlyout {...defaultProps} esqlQueries={['FROM logs']} />);
    expect(screen.getByRole('button', { name: 'Apply and close' })).not.toBeDisabled();
  });

  it('cannot be applied or previewed while a blank query has others after it', () => {
    mockUseEditFlyoutState.mockReturnValue({
      ...baseFlyoutState,
      draftQueries: drafts('FROM logs', '', 'FROM c'),
      draftTemplate: '<p>hi</p>',
      emptyQueryPosition: 2,
    });
    render(<EditCustomContentFlyout {...defaultProps} esqlQueries={['FROM logs']} />);
    expect(screen.getByRole('button', { name: 'Apply and close' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Run preview' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Refine with chat' })).toBeDisabled();
  });

  it('says why the buttons are off when hovering one of them', async () => {
    mockUseEditFlyoutState.mockReturnValue({
      ...baseFlyoutState,
      draftQueries: drafts('FROM logs', '', 'FROM c'),
      draftTemplate: '<p>hi</p>',
      emptyQueryPosition: 2,
    });
    render(<EditCustomContentFlyout {...defaultProps} esqlQueries={['FROM logs']} />);

    // A disabled button gets no pointer events; the tooltip listens on the element around it.
    const anchor = screen.getByRole('button', { name: 'Refine with chat' }).parentElement!;
    fireEvent.mouseOver(anchor);
    fireEvent.focus(anchor);

    expect(
      await screen.findByText('Query 2 is empty. Fill it in to continue.')
    ).toBeInTheDocument();
  });

  it('hands the queries of the panel to the state, so a preview can fetch them all', () => {
    render(
      <EditCustomContentFlyout
        {...defaultProps}
        esqlQueries={['FROM logs', 'FROM metrics', 'FROM traces']}
      />
    );

    expect(mockUseEditFlyoutState).toHaveBeenCalledWith(
      expect.objectContaining({ esqlQueries: ['FROM logs', 'FROM metrics', 'FROM traces'] })
    );
  });

  it('links to the custom panels docs', () => {
    render(<EditCustomContentFlyout {...defaultProps} />);

    expect(screen.getByTestId('customContentFlyoutDocsLink')).toHaveAttribute(
      'href',
      'https://docs.example/custom-panels'
    );
  });

  describe('Cancel', () => {
    it('calls onClose without saving', async () => {
      const onSave = jest.fn();
      const onClose = jest.fn();
      render(<EditCustomContentFlyout {...defaultProps} onSave={onSave} onClose={onClose} />);

      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

      expect(onSave).not.toHaveBeenCalled();
      expect(onClose).toHaveBeenCalled();
    });
  });

  describe('Run Preview', () => {
    it('is disabled when the template is empty', () => {
      mockUseEditFlyoutState.mockReturnValue({ ...baseFlyoutState, draftTemplate: '   ' });
      render(<EditCustomContentFlyout {...defaultProps} />);
      expect(screen.getByRole('button', { name: 'Run preview' })).toBeDisabled();
    });

    it('is enabled whenever there is a template, even with no unsaved edits', () => {
      mockUseEditFlyoutState.mockReturnValue({
        ...baseFlyoutState,
        draftQueries: drafts('FROM logs'),
        draftTemplate: '<p>hi</p>',
      });
      render(
        <EditCustomContentFlyout
          {...defaultProps}
          esqlQueries={['FROM logs']}
          template="<p>hi</p>"
        />
      );
      expect(screen.getByRole('button', { name: 'Run preview' })).not.toBeDisabled();
    });

    it('is enabled when the draft differs from the saved value', () => {
      mockUseEditFlyoutState.mockReturnValue({
        ...baseFlyoutState,
        draftTemplate: '<p>edited</p>',
      });
      render(<EditCustomContentFlyout {...defaultProps} template="<p>hi</p>" />);
      expect(screen.getByRole('button', { name: 'Run preview' })).not.toBeDisabled();
    });

    it('calls handleRender when clicked', async () => {
      const handleRender = jest.fn();
      mockUseEditFlyoutState.mockReturnValue({
        ...baseFlyoutState,
        draftQueries: drafts('FROM logs'),
        draftTemplate: '<p>hi</p>',
        handleRender,
      });
      render(<EditCustomContentFlyout {...defaultProps} esqlQueries={['FROM other']} />);

      await userEvent.click(screen.getByRole('button', { name: 'Run preview' }));

      expect(handleRender).toHaveBeenCalled();
    });
  });

  describe('chat button', () => {
    it('is hidden when AI is not available', () => {
      mockUseEditFlyoutState.mockReturnValue({ ...baseFlyoutState, isAiAvailable: false });
      render(<EditCustomContentFlyout {...defaultProps} />);
      expect(screen.queryByRole('button', { name: /with chat/i })).not.toBeInTheDocument();
    });

    it('shows "Generate with chat" when the template is empty', () => {
      mockUseEditFlyoutState.mockReturnValue({ ...baseFlyoutState, draftTemplate: '' });
      render(<EditCustomContentFlyout {...defaultProps} />);
      expect(screen.getByRole('button', { name: 'Generate with chat' })).toBeInTheDocument();
    });

    it('shows "Refine with chat" when the template has content', () => {
      mockUseEditFlyoutState.mockReturnValue({
        ...baseFlyoutState,
        draftTemplate: '<p>hi</p>',
      });
      render(<EditCustomContentFlyout {...defaultProps} />);
      expect(screen.getByRole('button', { name: 'Refine with chat' })).toBeInTheDocument();
    });

    it('calls onGenerateWithChat with the draft template and queries when clicked', async () => {
      const onGenerateWithChat = jest.fn();
      mockUseEditFlyoutState.mockReturnValue({
        ...baseFlyoutState,
        draftQueries: drafts('FROM logs'),
        draftTemplate: '<p>hi</p>',
      });
      render(<EditCustomContentFlyout {...defaultProps} onGenerateWithChat={onGenerateWithChat} />);

      await userEvent.click(screen.getByRole('button', { name: 'Refine with chat' }));

      expect(onGenerateWithChat).toHaveBeenCalledWith('<p>hi</p>', ['FROM logs']);
      expect(mockTelemetry.trackGenerateWithChatClicked).toHaveBeenCalledWith({
        triggerSource: 'flyout',
        hasExistingTemplate: true,
      });
    });

    it('calls onGenerateWithChat when clicked with an empty template', async () => {
      const onGenerateWithChat = jest.fn();
      render(<EditCustomContentFlyout {...defaultProps} onGenerateWithChat={onGenerateWithChat} />);

      await userEvent.click(screen.getByRole('button', { name: 'Generate with chat' }));

      expect(onGenerateWithChat).toHaveBeenCalledWith('', []);
      expect(mockTelemetry.trackGenerateWithChatClicked).toHaveBeenCalledWith({
        triggerSource: 'flyout',
        hasExistingTemplate: false,
      });
    });

    it('treats a template of only whitespace as none, so the chat generates a new one', async () => {
      const onGenerateWithChat = jest.fn();
      mockUseEditFlyoutState.mockReturnValue({ ...baseFlyoutState, draftTemplate: ' \n ' });
      render(<EditCustomContentFlyout {...defaultProps} onGenerateWithChat={onGenerateWithChat} />);

      await userEvent.click(screen.getByRole('button', { name: 'Generate with chat' }));

      expect(onGenerateWithChat).toHaveBeenCalledWith('', []);
      expect(mockTelemetry.trackGenerateWithChatClicked).toHaveBeenCalledWith({
        triggerSource: 'flyout',
        hasExistingTemplate: false,
      });
    });
  });
});
