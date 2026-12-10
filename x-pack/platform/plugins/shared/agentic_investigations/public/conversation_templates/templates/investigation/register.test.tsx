/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import type { Conversation } from '@kbn/agent-builder-common';
import { serializeTeamRoles } from '../../../../common';
import { useInvestigation } from '../../../investigations/hooks/use_investigation';
import { useCanManageInvestigations } from '../../../investigations/hooks/use_can_manage_investigations';
import { registerTeamProvider, type TeamProvider } from '../../../investigations/team_provider';
import type { TemplateRegistrationContext } from '../../registry/types';
import { investigationTemplate } from './register';

jest.mock('../../../investigations/hooks/use_investigation');
jest.mock('../../../investigations/hooks/use_can_manage_investigations');
jest.mock('@kbn/kibana-react-plugin/public', () => ({
  KibanaContextProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useKibana: () => ({
    services: {
      notifications: { toasts: { addDanger: jest.fn() } },
      application: { navigateToUrl: jest.fn() },
    },
  }),
}));

// Agent Builder's side: what the template registers, loaded the way the flyout loads it.
let definition: any;
const tabs = new Map<string, any>();
const conversationTemplates = {
  registerTab: (id: string, factory: () => unknown) => tabs.set(id, factory()),
  registerTemplateUIDefinition: (_id: string, factory: (deps: unknown) => unknown) => {
    definition = factory({
      openFullscreenConversation: jest.fn(),
      getConversationUrl: () => '/c1',
    });
  },
};

const conversation = {
  id: 'c1',
  agent_id: 'agent',
  title: 'Errors in kibana',
  created_at: '2026-12-09T10:00:00.000Z',
  metadata: {
    status: 'open',
    severity: 'medium',
    team: 'kibana',
    teams: ['kibana'],
    routing: 'routed',
    services: ['kibana'],
    handover_team: 'pay',
    handover_service: 'payment-service',
    team_roles: serializeTeamRoles([
      {
        team_id: 'kibana',
        name: 'Kibana',
        role: 'responsible',
        reason: 'alerted_on',
        set_by: 'rule',
        set_at: '2026-12-09T10:00:00.000Z',
        service: 'kibana',
      },
    ]),
  },
} as unknown as Conversation;

const queryClient = new QueryClient();
const Provider = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
);

const register = () => {
  const getRouting = jest.fn();
  const setServices = jest.fn().mockResolvedValue(undefined);
  registerTeamProvider({
    listTeams: jest.fn(async () => []),
    listServices: jest.fn(async () => [
      { name: 'kibana', state: 'confirmed' },
      { name: 'fleet', state: 'known' },
    ]),
    setServices,
    setServiceOwner: jest.fn(),
    applyOwnership: jest.fn(),
    getRouting,
    setResponsible: jest.fn(),
    decideHandover: jest.fn(),
  } as TeamProvider);
  investigationTemplate.register({
    templateId: 'investigation',
    core: { notifications: { toasts: {} } },
    startDeps: { agentBuilder: { conversationTemplates } },
    services: {},
    escalationsEnabled: false,
    makeLazyWithProviders: () => () => null,
    loadFlyoutProvider: async () => Provider,
    groupedAttachments: {},
    renderAssignees: () => <span>assignees</span>,
    renderStatus: () => <span>status</span>,
    getImpactEntityOpener: () => undefined,
  } as unknown as TemplateRegistrationContext);
  return { getRouting, setServices };
};

beforeEach(() => {
  definition = undefined;
  tabs.clear();
  (useCanManageInvestigations as jest.Mock).mockReturnValue(true);
  (useInvestigation as jest.Mock).mockReturnValue({ data: undefined });
});

describe('investigation template, end to end', () => {
  it('renders the flyout header with Responsible, Impacted teams, Causal service and Impacted services in the panel, from the conversation', async () => {
    const { getRouting } = register();
    const { Provider: FlyoutProvider, useDetailsFlyout } = await definition.detailsFlyout.load();
    const Header = () => {
      const { header } = useDetailsFlyout({ conversation, isOpenedFromChat: true });
      return (
        <>
          {header.infoBlocks?.map(
            ({
              id,
              title,
              titleTooltip,
              children,
            }: {
              id: string;
              title: string;
              titleTooltip?: string;
              children: React.ReactNode;
            }) => (
              <div key={id} data-test-subj={`block-${id}`} title={titleTooltip}>
                {title}
                {children}
              </div>
            )
          )}
        </>
      );
    };
    render(
      <EuiProvider>
        <I18nProvider>
          <FlyoutProvider>
            <Header />
          </FlyoutProvider>
        </I18nProvider>
      </EuiProvider>
    );

    expect(
      Array.from(document.querySelectorAll('[data-test-subj^="block-"]')).map((node) =>
        node.getAttribute('data-test-subj')
      )
    ).toEqual([
      'block-status',
      'block-severity',
      'block-responsible',
      'block-affected',
      'block-causal-service',
      'block-impacted-services',
      'block-assignees',
    ]);
    expect(screen.getByTestId('investigationResponsibleBadge')).toHaveTextContent('Kibana');
    expect(screen.getByTestId('block-responsible')).toHaveAttribute(
      'title',
      'The team that takes action to remediate this investigation.'
    );
    expect(screen.getByTestId('block-status')).not.toHaveAttribute('title');
    // The tooltips sit on the labels only, in plain words.
    expect(screen.getByTestId('block-causal-service')).toHaveAttribute(
      'title',
      'The service causing the problem, which needs the fix.'
    );
    expect(screen.getByTestId('block-impacted-services')).toHaveAttribute(
      'title',
      'Services impacted by the problem.'
    );
    // An old investigation with only the combined list: the alerted-on service is impacted, and
    // the service the hand-off names is prefilled as the cause.
    expect(screen.getByTestId('block-causal-service')).toHaveTextContent(
      'Causal servicepayment-service'
    );
    expect(screen.getByTestId('block-impacted-services')).toHaveTextContent(
      'Impacted serviceskibana'
    );
    expect(screen.getByTestId('investigationService-kibana')).toBeInTheDocument();
    expect(getRouting).not.toHaveBeenCalled();
    // The old row under the title is gone.
    expect(screen.queryByTestId('investigationFlyoutHeaderMeta')).not.toBeInTheDocument();
  });

  it('saves the causal and the impacted services from the header, without touching routing', async () => {
    const { getRouting, setServices } = register();
    const { Provider: FlyoutProvider, useDetailsFlyout } = await definition.detailsFlyout.load();
    const Header = () => {
      const { header } = useDetailsFlyout({ conversation, isOpenedFromChat: true });
      return (
        <>
          {header.infoBlocks?.map(({ id, children }: any) => (
            <div key={id}>{children}</div>
          ))}
        </>
      );
    };
    render(
      <EuiProvider>
        <I18nProvider>
          <FlyoutProvider>
            <Header />
          </FlyoutProvider>
        </I18nProvider>
      </EuiProvider>
    );

    fireEvent.click(screen.getByTestId('investigationCausalServicesEdit'));
    fireEvent.click(await screen.findByTestId('investigationCausalServicesList-option-fleet'));
    // Shown at once, before the server answers.
    expect(screen.getByTestId('investigationService-fleet')).toBeInTheDocument();
    await waitFor(() =>
      expect(setServices).toHaveBeenCalledWith('c1', {
        causal: ['payment-service', 'fleet'],
        impacted: ['kibana'],
      })
    );
    expect(getRouting).not.toHaveBeenCalled();
  });

  it('renders the hand-off and who is involved at the top of the Overview tab', async () => {
    register();
    await definition.detailsFlyout.load();
    const Overview = tabs.get('investigation.overview').content;
    render(
      <EuiProvider>
        <I18nProvider>
          <Provider>
            <Overview conversation={conversation} isOpenedFromChat />
          </Provider>
        </I18nProvider>
      </EuiProvider>
    );

    expect(screen.getByTestId('investigationHandover')).toHaveTextContent(
      'Cause looks like payment-service, owned by pay.'
    );
    expect(screen.getByTestId('investigationWhoIsInvolved')).toBeInTheDocument();
  });
});
