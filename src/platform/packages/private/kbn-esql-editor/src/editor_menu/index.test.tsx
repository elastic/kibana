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
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { coreMock, notificationServiceMock } from '@kbn/core/public/mocks';
import { AI_AVAILABILITY_ROUTE } from '@kbn/esql-types';
import { ESQLMenu } from '.';
import { searchTooltipLabel, searchWithNlTooltipLabel } from './menu_i18n';
import { clearAiAvailabilityCache } from '../hooks/use_ai_availability';
import { EsqlEditorActionsProvider } from '../editor_actions/context';
import { EsqlEditorActionsRegister } from '../editor_actions/register';
import type { EsqlEditorActionsRegisterProps } from '../editor_actions/register';

jest.mock('./help_popover', () => {
  const ReactActual = jest.requireActual('react');
  return {
    HelpPopover: (props: { hideRecommendedQueries?: boolean; onOpenDocs: () => void }) =>
      ReactActual.createElement('button', {
        type: 'button',
        'data-test-subj': 'esql-help-popover-button',
        'data-hide-recommended': String(Boolean(props.hideRecommendedQueries)),
        onClick: props.onOpenDocs,
      }),
    useMenuPopoverStyles: () => '',
    useHelpMenuPanels: ({ onOpenDocs }: { onOpenDocs: () => void }) => [
      {
        id: 'help',
        items: [{ name: 'Quick reference', onClick: onOpenDocs, 'data-test-subj': 'open-docs' }],
      },
    ],
  };
});

const mockFlyoutRender = jest.fn();

jest.mock('@kbn/language-documentation', () => {
  const actual = jest.requireActual('@kbn/language-documentation');
  return {
    ...actual,
    LanguageDocumentationFlyout: (props: object) => {
      mockFlyoutRender(props);
      return <actual.LanguageDocumentationFlyout {...props} />;
    },
  };
});

const startMock = coreMock.createStart();
startMock.chrome.getActiveSolutionNavId$.mockReturnValue(new BehaviorSubject('oblt'));
startMock.http.get = jest
  .fn()
  .mockImplementation((url: string) =>
    Promise.resolve(
      url === AI_AVAILABILITY_ROUTE ? { available: true } : { recommendedQueries: [] }
    )
  );
startMock.notifications = notificationServiceMock.createStartContract();

const setCanCreateView = (canCreate: boolean) => {
  startMock.application.capabilities = {
    ...startMock.application.capabilities,
    esqlViews: { create: canCreate },
  };
};

const services = { core: startMock, data: { dataViews: {} } };

const aiServices = {
  ...services,
  esql: {
    isInferenceAvailable: true,
    getLicense: jest.fn().mockResolvedValue({ status: 'active', hasAtLeast: () => true }),
  },
};

const renderMenu = async (
  props: React.ComponentProps<typeof ESQLMenu> = {},
  actions: EsqlEditorActionsRegisterProps = {},
  contextServices: object = services
) =>
  act(async () => {
    render(
      <KibanaContextProvider services={contextServices as any}>
        <EsqlEditorActionsProvider>
          <EsqlEditorActionsRegister {...actions} />
          <ESQLMenu {...props} />
        </EsqlEditorActionsProvider>
      </KibanaContextProvider>
    );
  });

describe('ESQLMenu', () => {
  beforeEach(() => {
    localStorage.clear();
    setCanCreateView(true);
    clearAiAvailabilityCache();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('does not render the visor (search) button by default when the editor is not inline', async () => {
    await renderMenu();
    expect(screen.queryByTestId('esql-menu-button')).not.toBeInTheDocument();
  });

  it('renders the visor (search) button when the editor is inline', async () => {
    await renderMenu({}, { editorIsInline: true });
    expect(screen.getByTestId('esql-menu-button')).toBeInTheDocument();
  });

  it('hides the visor (search) button when hideVisor is set, even if inline', async () => {
    await renderMenu({ hideVisor: true }, { editorIsInline: true });
    expect(screen.queryByTestId('esql-menu-button')).not.toBeInTheDocument();
    expect(screen.getByTestId('esql-help-popover-button')).toBeInTheDocument();
  });

  it('forwards hideRecommendedQueries to the help popover', async () => {
    await renderMenu({ hideRecommendedQueries: true });
    expect(screen.getByTestId('esql-help-popover-button')).toHaveAttribute(
      'data-hide-recommended',
      'true'
    );
  });

  it('does not hide recommended queries by default', async () => {
    await renderMenu();
    expect(screen.getByTestId('esql-help-popover-button')).toHaveAttribute(
      'data-hide-recommended',
      'false'
    );
  });

  it('hides create view unless the host opts in', async () => {
    await renderMenu({}, { currentQuery: 'FROM logs-*' });
    expect(screen.queryByRole('button', { name: 'Create view' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('ESQLEditor-create-view-dot')).not.toBeInTheDocument();
  });

  it('marks create view with a primary dot', async () => {
    await renderMenu({ enableCreateView: true }, { currentQuery: 'FROM logs-*' });
    expect(screen.getByTestId('ESQLEditor-create-view-dot')).toBeInTheDocument();
  });

  it('dismisses the create view dot on click and remembers it after remounting', async () => {
    await renderMenu({ enableCreateView: true }, { currentQuery: 'FROM logs-*' });

    fireEvent.click(screen.getByRole('button', { name: 'Create view' }));

    const dialog = await screen.findByRole('dialog', { name: 'Create view' });
    expect(screen.queryByTestId('ESQLEditor-create-view-dot')).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Create view' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('ESQLEditor-create-view-dot')).not.toBeInTheDocument();

    cleanup();
    await renderMenu({ enableCreateView: true }, { currentQuery: 'FROM logs-*' });

    expect(screen.queryByTestId('ESQLEditor-create-view-dot')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create view' })).toBeEnabled();
  });

  it('hides create view when the user lacks the create privilege, even if the host opts in', async () => {
    setCanCreateView(false);
    await renderMenu({ enableCreateView: true }, { currentQuery: 'FROM logs-*' });
    expect(screen.queryByRole('button', { name: 'Create view' })).not.toBeInTheDocument();
  });

  it('disables create view when the query is empty', async () => {
    await renderMenu({ enableCreateView: true });
    const createButton = screen.getByRole('button', { name: 'Create view' });
    expect(createButton).toBeDisabled();

    fireEvent.click(createButton);

    expect(screen.getByTestId('ESQLEditor-create-view-dot')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Create view' })).not.toBeInTheDocument();
  });

  it('opens the create view modal for the current query', async () => {
    await renderMenu({ enableCreateView: true }, { currentQuery: 'FROM logs-*' });
    const createButton = screen.getByRole('button', { name: 'Create view' });
    expect(createButton).toBeEnabled();

    fireEvent.click(createButton);

    const dialog = await screen.findByRole('dialog', { name: 'Create view' });
    expect(dialog).toHaveTextContent('FROM logs-*');
  });

  it('keeps create view available when history is hidden', async () => {
    await renderMenu(
      { hideHistory: true, enableCreateView: true },
      { currentQuery: 'FROM logs-*' }
    );
    expect(screen.getByRole('button', { name: 'Create view' })).toBeEnabled();
    expect(screen.queryByTestId('ESQLEditor-toggle-query-history-icon')).not.toBeInTheDocument();
  });

  it('lists the generate-from-comment shortcut only when AI is available', async () => {
    await renderMenu();
    fireEvent.click(screen.getByTestId('editorKeyboardShortcutsButton'));
    expect(await screen.findByText('Prettify query')).toBeInTheDocument();
    expect(screen.queryByText('Generate ES|QL from comment')).not.toBeInTheDocument();
    cleanup();

    await renderMenu({}, {}, aiServices);
    fireEvent.click(screen.getByTestId('editorKeyboardShortcutsButton'));
    expect(await screen.findByText('Generate ES|QL from comment')).toBeInTheDocument();
  });

  describe('collapsed actions', () => {
    const openOverflow = async () => {
      fireEvent.click(screen.getByTestId('ESQLEditor-more-actions'));
      return screen.findByTestId('ESQLEditor-more-actions-panel');
    };

    it('does not collapse unless asked to', async () => {
      await renderMenu();
      expect(screen.queryByTestId('ESQLEditor-more-actions')).not.toBeInTheDocument();
      expect(screen.getByTestId('ESQLEditor-toggle-starred-query-icon')).toBeInTheDocument();
    });

    it('keeps prettify, shortcuts and create view inline and moves the rest under the menu', async () => {
      await renderMenu(
        { collapseActions: true, onPrettifyQuery: jest.fn(), enableCreateView: true },
        { editorIsInline: true, currentQuery: 'FROM logs-*' }
      );

      expect(screen.getByTestId('ESQLEditor-toggleWordWrap')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Create view' })).toBeInTheDocument();
      expect(screen.queryByTestId('ESQLEditor-toggle-starred-query-icon')).not.toBeInTheDocument();
      expect(screen.queryByTestId('ESQLEditor-toggle-query-history-icon')).not.toBeInTheDocument();
      expect(screen.queryByTestId('esql-menu-button')).not.toBeInTheDocument();
      expect(screen.queryByTestId('esql-help-popover-button')).not.toBeInTheDocument();

      const panel = await openOverflow();

      expect(
        within(panel).getByTestId('ESQLEditor-toggle-starred-query-menu-item')
      ).toBeInTheDocument();
      expect(
        within(panel).getByTestId('ESQLEditor-toggle-query-history-menu-item')
      ).toBeInTheDocument();
      expect(within(panel).getByTestId('esql-help-menu-item')).toBeInTheDocument();
      expect(within(panel).getByTestId('esql-search-menu-item')).toBeInTheDocument();
    });

    it('does not offer the search action when the editor is not inline', async () => {
      await renderMenu({ collapseActions: true });
      const panel = await openOverflow();
      expect(within(panel).queryByTestId('esql-search-menu-item')).not.toBeInTheDocument();
    });

    it('labels the search action with the natural-language tooltip when it is enabled', async () => {
      await renderMenu({ collapseActions: true }, { editorIsInline: true }, aiServices);
      const panel = await openOverflow();
      expect(within(panel).getByTestId('esql-search-menu-item')).toHaveTextContent(
        searchWithNlTooltipLabel
      );
    });

    it('labels the search action with the plain tooltip when natural language is off', async () => {
      await renderMenu({ collapseActions: true }, { editorIsInline: true });
      const panel = await openOverflow();
      expect(within(panel).getByTestId('esql-search-menu-item')).toHaveTextContent(
        searchTooltipLabel
      );
    });

    it('runs the toggle handlers from the menu and closes it', async () => {
      const toggleStarredQuery = jest.fn();
      const toggleHistory = jest.fn();
      const toggleVisor = jest.fn();
      await renderMenu(
        { collapseActions: true },
        {
          editorIsInline: true,
          canToggleStarredQuery: true,
          toggleStarredQuery,
          toggleHistory,
          toggleVisor,
        }
      );

      for (const [testId, handler] of [
        ['ESQLEditor-toggle-starred-query-menu-item', toggleStarredQuery],
        ['ESQLEditor-toggle-query-history-menu-item', toggleHistory],
        ['esql-search-menu-item', toggleVisor],
      ] as const) {
        const panel = await openOverflow();
        fireEvent.click(within(panel).getByTestId(testId));
        expect(handler).toHaveBeenCalledTimes(1);
        await waitFor(() =>
          expect(screen.queryByTestId('ESQLEditor-more-actions-panel')).not.toBeInTheDocument()
        );
      }
    });

    it('does not reopen the menu after the layout widens and narrows again', async () => {
      const Toggle = () => {
        const [collapse, setCollapse] = React.useState(true);
        return (
          <>
            <button data-test-subj="toggle" onClick={() => setCollapse((isOn) => !isOn)} />
            <ESQLMenu collapseActions={collapse} />
          </>
        );
      };
      await act(async () => {
        render(
          <KibanaContextProvider services={services as any}>
            <EsqlEditorActionsProvider>
              <EsqlEditorActionsRegister />
              <Toggle />
            </EsqlEditorActionsProvider>
          </KibanaContextProvider>
        );
      });
      await openOverflow();

      fireEvent.click(screen.getByTestId('toggle'));
      expect(await screen.findByTestId('esql-help-popover-button')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('toggle'));

      expect(await screen.findByTestId('ESQLEditor-more-actions')).toBeInTheDocument();
      expect(screen.queryByTestId('ESQLEditor-more-actions-panel')).not.toBeInTheDocument();
    });

    it('keeps help inline when it is the only action that could be collapsed', async () => {
      await renderMenu({ collapseActions: true, hideHistory: true });
      expect(screen.queryByTestId('ESQLEditor-more-actions')).not.toBeInTheDocument();
      expect(screen.getByTestId('esql-help-popover-button')).toBeInTheDocument();
    });
  });

  describe('docs flyout', () => {
    const Harness = ({
      onVisibilityChange,
    }: {
      onVisibilityChange?: (isOpen: boolean) => void;
    }) => {
      const [collapse, setCollapse] = React.useState(false);
      return (
        <>
          <button data-test-subj="collapse" onClick={() => setCollapse(true)} />
          <ESQLMenu
            collapseActions={collapse}
            onESQLDocsFlyoutVisibilityChanged={onVisibilityChange}
          />
        </>
      );
    };

    const renderHarness = (onVisibilityChange?: (isOpen: boolean) => void) =>
      act(async () => {
        render(
          <KibanaContextProvider services={services as any}>
            <EsqlEditorActionsProvider>
              <EsqlEditorActionsRegister editorIsInline={false} />
              <Harness onVisibilityChange={onVisibilityChange} />
            </EsqlEditorActionsProvider>
          </KibanaContextProvider>
        );
      });

    it.each([
      ['standalone', {}],
      ['inline', { editorIsInline: true }],
    ])('does not mount the flyout until the docs are requested (%s editor)', async (_, actions) => {
      mockFlyoutRender.mockClear();
      await renderMenu({}, actions);

      expect(mockFlyoutRender).not.toHaveBeenCalled();
    });

    it('mounts the flyout once the docs are requested', async () => {
      mockFlyoutRender.mockClear();
      await renderMenu();

      fireEvent.click(screen.getByTestId('esql-help-popover-button'));

      expect(await screen.findByTestId('esqlInlineDocumentationFlyout')).toBeInTheDocument();
      // The Security timeline styles select on the class, which EUI's test build does not render.
      expect(mockFlyoutRender).toHaveBeenCalledWith(
        expect.objectContaining({ className: 'esqlInlineDocumentationFlyout' })
      );
    });

    it('keeps the search text when the flyout is closed and reopened', async () => {
      await renderMenu();
      const helpButton = screen.getByTestId('esql-help-popover-button');

      fireEvent.click(helpButton);
      fireEvent.change(await screen.findByTestId('language-documentation-navigation-search'), {
        target: { value: 'stats' },
      });
      fireEvent.click(helpButton);
      await waitFor(() =>
        expect(screen.queryByTestId('esqlInlineDocumentationFlyout')).not.toBeInTheDocument()
      );
      fireEvent.click(helpButton);

      expect(await screen.findByTestId('language-documentation-navigation-search')).toHaveValue(
        'stats'
      );
    });

    it('stays open when the footer switches to the collapsed layout', async () => {
      await renderHarness();
      fireEvent.click(screen.getByTestId('esql-help-popover-button'));
      expect(screen.getByTestId('esqlInlineDocumentationFlyout')).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('collapse'));

      expect(await screen.findByTestId('ESQLEditor-more-actions')).toBeInTheDocument();
      expect(screen.queryByTestId('esql-help-popover-button')).not.toBeInTheDocument();
      expect(screen.getByTestId('esqlInlineDocumentationFlyout')).toBeInTheDocument();
    });

    it('opens from the collapsed menu and reports its visibility', async () => {
      const onVisibilityChange = jest.fn();
      await renderHarness(onVisibilityChange);
      fireEvent.click(screen.getByTestId('collapse'));
      fireEvent.click(await screen.findByTestId('ESQLEditor-more-actions'));
      fireEvent.click(await screen.findByTestId('esql-help-menu-item'));

      fireEvent.click(await screen.findByTestId('open-docs'));

      expect(await screen.findByTestId('esqlInlineDocumentationFlyout')).toBeInTheDocument();
      expect(onVisibilityChange).toHaveBeenLastCalledWith(true);
    });

    it('delegates to the editor when the editor is inline', async () => {
      const toggleLanguageComponent = jest.fn();
      await renderMenu({}, { editorIsInline: true, toggleLanguageComponent });

      fireEvent.click(screen.getByTestId('esql-help-popover-button'));

      expect(toggleLanguageComponent).toHaveBeenCalledTimes(1);
    });
  });
});
