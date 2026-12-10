/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, renderHook, screen } from '@testing-library/react';
import { renderWithKibanaRenderContext } from '@kbn/test-jest-helpers';
import type { Conversation } from '@kbn/agent-builder-common';
import type { ConversationTemplateDetailsFlyoutDescriptor } from '@kbn/agent-builder-browser';
import {
  createInvestigationDetailsFlyoutModule,
  useEscalationDetailsFlyout,
  useInvestigationDetailsFlyout,
  type InvestigationDetailsFlyoutOptions,
} from './details_flyout';
import { ACTIONS_TRANSLATIONS } from '../components/actions/translations';

const OPEN_ESCALATION = ACTIONS_TRANSLATIONS.buttons.openEscalation;

const conversation = (overrides: Partial<Conversation> = {}) =>
  ({
    id: 'investigation-1',
    agent_id: 'agent-1',
    title: 'Checkout errors',
    template_id: 'investigation',
    created_at: '2026-09-01T10:00:00.000Z',
    metadata: { status: 'open', severity: 'high' },
    ...overrides,
  }) as unknown as Conversation;

const baseOptions: InvestigationDetailsFlyoutOptions = { onOpenChat: jest.fn() };

const renderInvestigation = (
  options: Partial<InvestigationDetailsFlyoutOptions> = {},
  { isOpenedFromChat = false, overrides = {} } = {}
) =>
  renderHook(() =>
    useInvestigationDetailsFlyout(
      { conversation: conversation(overrides), isOpenedFromChat },
      { ...baseOptions, ...options }
    )
  ).result.current;

/** Renders a descriptor's header blocks, which hold the render props' output. */
const renderBlocks = ({ header }: ConversationTemplateDetailsFlyoutDescriptor) =>
  renderWithKibanaRenderContext(
    <>
      {header.infoBlocks?.map(({ id, title, children }) => (
        <div key={id} data-test-subj={`block-${id}`}>
          {title}
          {children}
        </div>
      ))}
    </>
  );

/**
 * Renders a module the way Agent Builder does: the descriptor inside the module's `Provider`, with
 * the footer actions as buttons.
 */
const renderModule = (
  options: Partial<InvestigationDetailsFlyoutOptions>,
  initialConversation: Conversation = conversation()
) => {
  const { Provider, useDetailsFlyout } = createInvestigationDetailsFlyoutModule({
    ...baseOptions,
    ...options,
  });
  let setShown: (shown: Conversation) => void = () => {};
  const Flyout = () => {
    const [shown, setShownState] = React.useState(initialConversation);
    setShown = setShownState;
    const { footer } = useDetailsFlyout({ conversation: shown, isOpenedFromChat: false });
    return (
      <>
        {footer?.primary && (
          <button onClick={footer.primary.onClick}>{footer.primary.label}</button>
        )}
      </>
    );
  };
  if (!Provider) throw new Error('Expected a Provider');
  renderWithKibanaRenderContext(
    <Provider>
      <Flyout />
    </Provider>
  );
  return { showConversation: (shown: Conversation) => act(() => setShown(shown)) };
};

describe('useInvestigationDetailsFlyout', () => {
  it('renders the severity picker for an investigation with a severity', () => {
    const renderSeverity = jest.fn(() => <div>Severity picker</div>);
    renderBlocks(renderInvestigation({ renderSeverity }));

    expect(screen.getByText('Severity picker')).toBeInTheDocument();
    expect(renderSeverity).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: 'investigation-1', severity: 'high' })
    );
  });

  it('has three info blocks in row one, none empty, when only a below-blocks row is used', () => {
    const descriptor = renderInvestigation({ renderSeverity: () => <div>Severity picker</div> });

    expect(descriptor.header.infoBlocks?.map(({ id }) => id)).toEqual([
      'status',
      'severity',
      'assignees',
    ]);
  });

  it('with compactHeader pins status, severity and assignees and turns off collapse-on-scroll', () => {
    const descriptor = renderInvestigation({
      compactHeader: true,
      renderStatus: () => <button type="button">Open</button>,
      renderSeverity: () => <button type="button">High</button>,
      renderAssignees: () => <span>Ana</span>,
    });

    expect(descriptor.header.infoBlocks).toEqual([]);
    expect(descriptor.header.badges).toEqual([]);
    expect(descriptor.header.collapseOnScroll).toBe(false);

    renderWithKibanaRenderContext(<>{descriptor.header.description}</>);
    expect(screen.getByTestId('investigationFlyoutCompactMeta')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'High' })).toBeInTheDocument();
    expect(screen.getByText('Ana')).toBeInTheDocument();
    expect(screen.getByText(/Since/)).toBeInTheDocument();
  });

  it('with compactHeader ignores context header blocks (ownership belongs in Overview)', () => {
    const useHeaderBlocks = jest.fn(() => [
      { id: 'responsible', title: 'Responsible', value: <span>team</span> },
    ]);
    const descriptor = renderInvestigation({
      compactHeader: true,
      context: { useHeaderBlocks },
    });

    expect(descriptor.header.infoBlocks).toEqual([]);
    expect(useHeaderBlocks).toHaveBeenCalled();
  });

  it('puts the context header blocks between severity and assignees, built from the conversation', () => {
    const useHeaderBlocks = jest.fn(({ conversation: shown }: { conversation: Conversation }) => [
      {
        id: 'responsible',
        title: 'Responsible',
        titleTooltip: 'The team that takes action.',
        value: <span>{shown.id} team</span>,
      },
      { id: 'affected', title: 'Affected (FYI)', value: 'None' },
      { id: 'services', title: 'Services', value: 'frontend' },
    ]);
    const descriptor = renderInvestigation({
      renderSeverity: () => <div>Severity picker</div>,
      context: { useHeaderBlocks },
    });

    expect(descriptor.header.infoBlocks?.map(({ id }) => id)).toEqual([
      'status',
      'severity',
      'responsible',
      'affected',
      'services',
      'assignees',
    ]);
    expect(descriptor.header.infoBlocks?.[2]).toMatchObject({
      titleTooltip: 'The team that takes action.',
    });
    expect(descriptor.header.infoBlocks?.[3]).not.toHaveProperty('titleTooltip');
    renderBlocks(descriptor);
    expect(screen.getByTestId('block-responsible')).toHaveTextContent('investigation-1 team');
    expect(useHeaderBlocks).toHaveBeenCalledWith(
      expect.objectContaining({ conversation: expect.objectContaining({ id: 'investigation-1' }) })
    );
  });

  it('renders the header meta row in the header description, with the conversation id', () => {
    const renderHeaderMeta = jest.fn(({ conversationId }: { conversationId: string }) => (
      <span>meta for {conversationId}</span>
    ));
    const { header } = renderInvestigation({ renderHeaderMeta });
    renderWithKibanaRenderContext(<>{header.description}</>);

    expect(screen.getByTestId('investigationFlyoutHeaderMeta')).toHaveTextContent(
      'meta for investigation-1'
    );
    expect(screen.getByText(/Since/)).toBeInTheDocument();
  });

  it('renders no header meta row without renderHeaderMeta', () => {
    renderWithKibanaRenderContext(<>{renderInvestigation().header.description}</>);
    expect(screen.queryByTestId('investigationFlyoutHeaderMeta')).not.toBeInTheDocument();
  });

  it('leaves the severity out for an investigation without one', () => {
    const renderSeverity = jest.fn(() => <div>Severity picker</div>);
    renderBlocks(
      renderInvestigation({ renderSeverity }, { overrides: { metadata: { status: 'open' } } })
    );

    expect(renderSeverity).not.toHaveBeenCalled();
    expect(screen.queryByTestId('block-severity')).not.toBeInTheDocument();
  });

  it("titles the header with the context's useTitle, as plain text", () => {
    const useTitle = jest.fn(({ title }) => `Named ${title}`);
    const { header } = renderInvestigation({ context: { useTitle } });

    expect(header.title).toBe('Named Checkout errors');
    expect(useTitle).toHaveBeenCalledWith({
      conversationId: 'investigation-1',
      title: 'Checkout errors',
    });
  });

  it("titles the header with the conversation's title without useTitle", () => {
    expect(renderInvestigation().header.title).toBe('Checkout errors');
  });

  it('shows the severity as a header badge without a live state or severity picker', () => {
    expect(renderInvestigation().header.badges).toEqual([
      expect.objectContaining({
        children: 'High',
        'data-test-subj': 'investigationFlyoutSeverity',
      }),
    ]);
    expect(renderInvestigation({ renderLiveState: () => <span>live</span> }).header.badges).toEqual(
      []
    );
  });

  it('offers Open chat, with AI styling, only outside the chat', () => {
    const onOpenChat = jest.fn();
    const { footer } = renderInvestigation({ onOpenChat });

    expect(footer?.secondary).toMatchObject({
      variant: 'ai',
      iconType: 'productAgent',
      'data-test-subj': 'investigationFlyoutOpenChat',
    });
    footer?.secondary?.onClick({} as never);
    expect(onOpenChat).toHaveBeenCalledWith({
      conversationId: 'investigation-1',
      agentId: 'agent-1',
    });

    expect(renderInvestigation({}, { isOpenedFromChat: true }).footer?.secondary).toBeUndefined();
  });

  it('offers no escalation without a modal renderer', () => {
    expect(renderInvestigation().footer?.primary).toBeUndefined();
  });

  it('opens the escalation modal from the footer action, and closes it', () => {
    const renderEscalationModal = jest.fn(({ mode, onClose }) => (
      <div>
        Escalation modal {mode}
        <button onClick={onClose}>Close modal</button>
      </div>
    ));
    renderModule({ renderEscalationModal });

    expect(screen.queryByText('Escalation modal create')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: OPEN_ESCALATION }));

    expect(screen.getByText('Escalation modal create')).toBeInTheDocument();
    expect(renderEscalationModal).toHaveBeenLastCalledWith(
      expect.objectContaining({
        investigation: expect.objectContaining({ title: 'Checkout errors' }),
      })
    );

    fireEvent.click(screen.getByRole('button', { name: 'Close modal' }));

    expect(screen.queryByText('Escalation modal create')).not.toBeInTheDocument();
  });

  it('keeps an open escalation modal on the investigation the flyout shows now', () => {
    const renderEscalationModal = jest.fn(({ investigation }) => (
      <div>Escalating {investigation.title}</div>
    ));
    const { showConversation } = renderModule(
      { renderEscalationModal },
      conversation({ title: 'Untitled investigation' })
    );
    fireEvent.click(screen.getByRole('button', { name: OPEN_ESCALATION }));
    expect(screen.getByText('Escalating Untitled investigation')).toBeInTheDocument();

    showConversation(conversation({ title: 'Checkout errors traced to payment-service' }));

    expect(
      screen.getByText('Escalating Checkout errors traced to payment-service')
    ).toBeInTheDocument();
  });

  it('hides Open an escalation from a user who may not escalate, inside the plugin Provider', () => {
    const PluginContext = React.createContext(false);
    renderModule({
      renderEscalationModal: () => null,
      context: {
        Provider: ({ children }) => (
          <PluginContext.Provider value={false}>{children}</PluginContext.Provider>
        ),
        useCanOpenEscalation: () => React.useContext(PluginContext),
      },
    });

    expect(screen.queryByRole('button', { name: OPEN_ESCALATION })).not.toBeInTheDocument();
  });

  it('shows "None" for assignees without renderAssignees or any assignee', () => {
    renderBlocks(renderInvestigation());

    expect(screen.getByTestId('block-assignees')).toHaveTextContent('None');
  });

  it('falls back to a read-only status badge without renderStatus', () => {
    renderBlocks(renderInvestigation());

    expect(screen.getByTestId('block-status')).toHaveTextContent('open');
  });
});

describe('useEscalationDetailsFlyout', () => {
  const escalation = conversation({
    id: 'escalation-1',
    title: 'High-severity alert cluster',
    template_id: 'escalation',
    metadata: { status: 'open', assignees: ['uid-1'] },
  });

  it('shows the header spinner while the escalation syncs, and has no footer', () => {
    const useEscalationSync = jest.fn(() => true);
    const { result } = renderHook(() =>
      useEscalationDetailsFlyout(
        { conversation: escalation, isOpenedFromChat: false },
        { context: { useEscalationSync } }
      )
    );

    expect(useEscalationSync).toHaveBeenCalledWith('escalation-1');
    expect(result.current.header.isLoading).toBe(true);
    expect(result.current.footer).toBeUndefined();
  });

  it('passes templateId "escalation" to renderStatus and renderAssignees', () => {
    const renderStatus = jest.fn(() => null);
    const renderAssignees = jest.fn(() => null);
    renderHook(() =>
      useEscalationDetailsFlyout(
        { conversation: escalation, isOpenedFromChat: false },
        { renderStatus, renderAssignees }
      )
    );

    expect(renderStatus).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: 'escalation-1', templateId: 'escalation' })
    );
    expect(renderAssignees).toHaveBeenCalledWith(
      expect.objectContaining({ templateId: 'escalation', assigneeUids: ['uid-1'] })
    );
  });
});
