/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { coreMock } from '@kbn/core/public/mocks';
import { I18nProvider } from '@kbn/i18n-react';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { fireEvent, render, screen, within } from '@testing-library/react';
import React from 'react';
import type {
  KiReferenceTarget,
  KiReferenceView,
  KiReferenceViewRelation,
} from '../../../../../../common/http_api/knowledge_indicators';
import { useSelectedKi } from '../../../../hooks/use_selected_ki';
import { groupKiReferences } from './view_ki_document_helpers';
import { ViewKiReferencesSection } from './view_ki_references_section';

const mockOpenKi = jest.fn();
const mockGetKiLinkProps = jest.fn(({ id, index }: { id: string; index: string }) => ({
  href: `/kd/${index}?doc=${id}`,
  onClick: mockOpenKi,
}));

jest.mock('../../../../hooks/use_selected_ki', () => ({
  useSelectedKi: jest.fn(),
}));

const mockUseSelectedKi = jest.mocked(useSelectedKi);

const ACTIVE: KiReferenceTarget = { index: 'my-index', status: 'active' };

const kiReference = (
  id: string,
  relation: KiReferenceViewRelation,
  { label, target = ACTIVE }: { label?: string; target?: KiReferenceTarget | null } = {}
): KiReferenceView => ({
  uri: `ki://${id}`,
  relation,
  kind: 'ki',
  id,
  ...(label !== undefined && { label }),
  ...(target !== null && { target }),
});

const otherReference = (
  uri: string,
  relation: KiReferenceViewRelation,
  label?: string
): KiReferenceView => ({ uri, relation, kind: 'other', ...(label !== undefined && { label }) });

const renderSection = (references: KiReferenceView[]) => {
  const services = coreMock.createStart();
  jest
    .spyOn(services.application, 'getUrlForApp')
    .mockImplementation((appId, options) => `/app/${appId}${options?.path ?? ''}`);

  return render(
    <I18nProvider>
      <EuiProvider>
        <KibanaContextProvider services={services}>
          <ViewKiReferencesSection groups={groupKiReferences(references)} />
        </KibanaContextProvider>
      </EuiProvider>
    </I18nProvider>
  );
};

describe('ViewKiReferencesSection', () => {
  beforeEach(() => {
    mockOpenKi.mockReset();
    mockUseSelectedKi.mockReturnValue({
      selectedKi: { kiId: 'current', index: 'my-index' },
      selectKi: jest.fn(),
      getKiLinkProps: mockGetKiLinkProps,
      getKiGraphLinkProps: jest.fn(),
      clearSelectedKi: jest.fn(),
    });
  });

  it('renders derived_from ki sources as links and other sources as plain text', () => {
    renderSection([
      otherReference('trace://t1', 'derived_from'),
      kiReference('m1', 'derived_from'),
    ]);

    const list = screen.getByTestId('contextViewKiReferencesList');
    expect(within(list).getByText('Created from')).toBeInTheDocument();
    expect(within(list).getByText('trace')).toBeInTheDocument();
    expect(within(list).getByText('t1')).toBeInTheDocument();
    expect(screen.getAllByTestId('contextViewKiReferenceLink')).toHaveLength(1);

    const link = within(list).getByTestId('contextViewKiReferenceLink');
    expect(link).toHaveAttribute('href', '/kd/my-index?doc=m1');
    fireEvent.click(link);
    expect(mockOpenKi).toHaveBeenCalledTimes(1);
  });

  it('links an Agent Builder conversation source to the conversation', () => {
    renderSection([
      {
        uri: 'conversation://conv-1',
        relation: 'derived_from',
        kind: 'conversation',
        id: 'conv-1',
        label: 'The conversation where this memory was recorded.',
      },
    ]);

    const link = screen.getByTestId('contextViewKiReferenceLink');
    expect(link).toHaveAttribute('href', '/app/agent_builder/conversations/conv-1');
    expect(
      within(link).getByText('The conversation where this memory was recorded.')
    ).toBeInTheDocument();
    expect(screen.queryByText('conv-1')).not.toBeInTheDocument();
  });

  it('renders session and dashboard derived_from sources as plain text', () => {
    renderSection([
      otherReference('session://s1/turn-1', 'derived_from'),
      otherReference('dashboard://d1', 'derived_from'),
    ]);

    const list = screen.getByTestId('contextViewKiReferencesList');
    expect(within(list).getByText('session')).toBeInTheDocument();
    expect(within(list).getByText('s1/turn-1')).toBeInTheDocument();
    expect(within(list).getByText('dashboard')).toBeInTheDocument();
    expect(within(list).getByText('d1')).toBeInTheDocument();
    expect(screen.queryByTestId('contextViewKiReferenceLink')).not.toBeInTheDocument();
  });

  it('renders workflow reference with scheme label and link', () => {
    renderSection([otherReference('workflow://my-wf', 'derived_from')]);

    const list = screen.getByTestId('contextViewKiReferencesList');
    expect(within(list).getByText('workflow')).toBeInTheDocument();
    expect(within(list).getByRole('link', { name: 'my-wf' })).toHaveAttribute(
      'href',
      '/app/workflows/my-wf'
    );
  });

  it('renders Dreaming label for a dreaming workflow reference', () => {
    const dreamingWorkflowId = 'system-context-engine-dreaming-ai-index-1';
    renderSection([otherReference(`workflow://${dreamingWorkflowId}`, 'derived_from')]);

    const list = screen.getByTestId('contextViewKiReferencesList');
    expect(within(list).getByRole('link', { name: 'Dreaming' })).toHaveAttribute(
      'href',
      `/app/workflows/${dreamingWorkflowId}`
    );
    expect(within(list).queryByText('workflow')).not.toBeInTheDocument();
  });

  it('links workflow reference with a label to the workflow', () => {
    renderSection([otherReference('workflow://my-wf', 'derived_from', 'Source workflow')]);

    const link = screen.getByTestId('contextViewKiReferenceLink');
    expect(link).toHaveAttribute('href', '/app/workflows/my-wf');
    expect(within(link).getByText('Source workflow')).toBeInTheDocument();
    expect(
      within(screen.getByTestId('contextViewKiReferencesList')).queryByText('my-wf')
    ).not.toBeInTheDocument();
  });

  it('labels a KI and opens it in its own index', () => {
    renderSection([
      kiReference('target-ki', 'relates_to', {
        label: 'New name',
        target: { index: 'other-backing-index', status: 'active' },
      }),
    ]);

    const link = screen.getByTestId('contextViewKiReferenceLink');
    expect(within(link).getByText('New name')).toBeInTheDocument();
    expect(screen.queryByTestId('contextViewKiReferenceStatus')).not.toBeInTheDocument();
    expect(link).toHaveAttribute('href', '/kd/other-backing-index?doc=target-ki');
  });

  it('links a deleted KI and marks it deleted', () => {
    renderSection([
      kiReference('gone', 'supersedes', {
        label: 'Gone fact',
        target: { index: 'my-index', status: 'deleted' },
      }),
    ]);

    const link = screen.getByTestId('contextViewKiReferenceLink');
    expect(within(link).getByText('Gone fact')).toBeInTheDocument();
    expect(screen.getByTestId('contextViewKiReferenceStatus')).toHaveTextContent('deleted');
    expect(link).toHaveAttribute('href', '/kd/my-index?doc=gone');
  });

  it('renders a KI that was not found as plain text', () => {
    renderSection([kiReference('missing', 'supersedes', { label: 'Missing fact', target: null })]);

    expect(screen.getByText('Missing fact')).toBeInTheDocument();
    expect(screen.queryByTestId('contextViewKiReferenceLink')).not.toBeInTheDocument();
    expect(screen.queryByTestId('contextViewKiReferenceStatus')).not.toBeInTheDocument();
  });

  it('shows a session turn as a conversation turn with its date', () => {
    renderSection([
      {
        uri: 'session://s1/turn-1',
        relation: 'derived_from',
        kind: 'session_turn',
        date: '2026-01-15T12:00:00.000Z',
      },
    ]);

    const turn = screen.getByTestId('contextViewKiReferenceSessionTurn');
    expect(turn).toHaveTextContent(/^Conversation turn /);
    expect(turn).not.toHaveAttribute('title');
    expect(within(turn).getByText('Conversation turn')).toHaveAttribute(
      'title',
      'session://s1/turn-1'
    );
    expect(screen.queryByText('2026-01-15T12:00:00.000Z')).not.toBeInTheDocument();
  });

  it('falls back to the id when a KI has no label', () => {
    renderSection([kiReference('target-ki', 'relates_to')]);

    expect(
      within(screen.getByTestId('contextViewKiReferenceLink')).getByText('target-ki')
    ).toBeInTheDocument();
  });

  it('renders the same uri twice in Other without key clashes', () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});

    renderSection([
      otherReference('index://logs-*', 'other'),
      otherReference('index://logs-*', 'other'),
    ]);

    expect(
      within(screen.getByTestId('contextViewKiReferencesList')).getAllByText('logs-*')
    ).toHaveLength(2);
    expect(
      consoleError.mock.calls.filter(([message]) => String(message).includes('same key'))
    ).toHaveLength(0);
    consoleError.mockRestore();
  });

  it('shows references without a known relation under Other', () => {
    renderSection([
      otherReference('index://logs-*', 'other'),
      kiReference('b', 'other', { label: 'custom related' }),
    ]);

    const list = screen.getByTestId('contextViewKiReferencesList');
    expect(within(list).getByText('Other')).toBeInTheDocument();
    expect(within(list).getByText('index')).toBeInTheDocument();
    expect(within(list).getByText('logs-*')).toBeInTheDocument();
    expect(within(list).getByText('custom related')).toBeInTheDocument();
  });

  it('renders non-ki uris as plain text in relates_to', () => {
    renderSection([otherReference('index://logs-*', 'relates_to')]);

    const list = screen.getByTestId('contextViewKiReferencesList');
    expect(within(list).getByText('index')).toBeInTheDocument();
    expect(within(list).getByText('logs-*')).toBeInTheDocument();
    expect(screen.queryByTestId('contextViewKiReferenceLink')).not.toBeInTheDocument();
  });

  it('shows the first 3 sources and expands the rest on demand', () => {
    renderSection(['a', 'b', 'c', 'd', 'e'].map((id) => kiReference(id, 'derived_from')));

    expect(screen.getAllByTestId('contextViewKiReferenceLink')).toHaveLength(3);

    fireEvent.click(screen.getByText('Show 2 more'));
    expect(screen.getAllByTestId('contextViewKiReferenceLink')).toHaveLength(5);

    fireEvent.click(screen.getByText('Show less'));
    expect(screen.getAllByTestId('contextViewKiReferenceLink')).toHaveLength(3);
  });

  it('has no toggle with 3 sources or fewer', () => {
    renderSection(['a', 'b', 'c'].map((id) => kiReference(id, 'derived_from')));

    expect(screen.queryByTestId('contextViewKiReferencesToggle')).not.toBeInTheDocument();
  });

  it('renders nothing when there are no references', () => {
    const { container } = renderSection([]);

    expect(screen.queryByTestId('contextViewKiReferencesSection')).not.toBeInTheDocument();
    expect(container).toBeEmptyDOMElement();
  });
});
