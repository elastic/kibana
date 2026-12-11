/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQueryClient } from '@kbn/react-query';
import { coreMock } from '@kbn/core/public/mocks';
import { agentBuilderMocks } from '@kbn/agent-builder-plugin/public/mocks';
import type { CasesPublicStart } from '@kbn/cases-plugin/public';
import {
  createFlyoutGroupedAttachmentsRegistry,
  registerAgenticInvestigationTemplateUI,
  registerEscalationTemplateUI,
} from '@kbn/agentic-investigations-common';
import type { ProposalsPublicPluginStart } from '@kbn/proposals-plugin/public';
import { escalationTemplate } from '../templates/escalation/register';
import { investigationTemplate } from '../templates/investigation/register';
import { resetInvestigationsPrivilegesCache } from '../../investigations/hooks/use_can_manage_investigations';
import { getSharedInvestigationsQueryClient } from '../../shared_query_client';
import { registerTemplate } from './register_template';

jest.mock('@kbn/agentic-investigations-common', () => ({
  ...jest.requireActual('@kbn/agentic-investigations-common'),
  registerAgenticInvestigationTemplateUI: jest.fn(),
  registerEscalationTemplateUI: jest.fn(),
}));

const mockRegisterInvestigation = registerAgenticInvestigationTemplateUI as jest.Mock;
const mockRegisterEscalation = registerEscalationTemplateUI as jest.Mock;

const register = ({
  proposals,
  cases,
  core = coreMock.createStart(),
  escalationsEnabled = true,
}: {
  proposals?: ProposalsPublicPluginStart;
  cases?: CasesPublicStart;
  core?: ReturnType<typeof coreMock.createStart>;
  escalationsEnabled?: boolean;
} = {}) => {
  const groupedAttachments = createFlyoutGroupedAttachmentsRegistry();
  registerTemplate({
    core,
    startDeps: { agentBuilder: agentBuilderMocks.createStart(), proposals, cases },
    escalationsEnabled,
    groupedAttachments,
    getImpactEntityOpener: () => undefined,
    templates: escalationsEnabled
      ? [investigationTemplate, escalationTemplate]
      : [investigationTemplate],
  });
  return {
    groupedAttachments,
    investigation: mockRegisterInvestigation.mock.calls[0][0],
    escalation: mockRegisterEscalation.mock.calls[0]?.[0],
  };
};

describe('registerTemplate', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetInvestigationsPrivilegesCache();
  });

  it('hands the investigation template the registry solutions register their groups on', () => {
    const { groupedAttachments, investigation } = register();

    expect(investigation.groupedAttachments).toBe(groupedAttachments);
  });

  it('registers both templates with the shared names and icons', () => {
    const { investigation, escalation } = register();

    expect(investigation).toEqual(
      expect.objectContaining({
        templateId: 'investigation',
        name: 'Investigation',
        icon: 'magnifyExclamation',
      })
    );
    expect(escalation).toEqual(
      expect.objectContaining({ templateId: 'escalation', name: 'Escalation', icon: 'warning' })
    );
  });

  it('registers every write slot without the UI capabilities, so they can decide at render time', () => {
    // A user can hold the API privileges through another feature, which the privileges probe
    // reports only after `start`, so registration does not depend on the UI capabilities.
    const { investigation, escalation } = register();

    expect(investigation.renderAssignees).toEqual(expect.any(Function));
    expect(investigation.renderStatus).toEqual(expect.any(Function));
    expect(investigation.loadDetailsFlyoutContext).toEqual(expect.any(Function));
    expect(escalation.renderAssignees).toEqual(expect.any(Function));
    expect(escalation.renderStatus).toEqual(expect.any(Function));
    expect(escalation.renderLinkedInvestigations).toEqual(expect.any(Function));
    expect(escalation.loadDetailsFlyoutContext).toEqual(expect.any(Function));
  });

  it('omits the escalation template when escalations are disabled', async () => {
    const { investigation, escalation } = register({ escalationsEnabled: false });

    const context = await investigation.loadDetailsFlyoutContext();
    expect(context.useTitle).toEqual(expect.any(Function));
    // The investigation's own write actions are unaffected.
    expect(investigation.renderStatus).toEqual(expect.any(Function));
    expect(escalation).toBeUndefined();
  });

  it('registers the overview, the running state, the title, and the brief card from the query API', () => {
    const { investigation } = register();

    expect(investigation.renderOverview).toEqual(expect.any(Function));
    expect(investigation.renderLiveState).toEqual(expect.any(Function));
    // The title is read from the query API through the flyout context's hook.
    expect(investigation.loadDetailsFlyoutContext).toEqual(expect.any(Function));
    expect(investigation.briefCard).toEqual(expect.any(Function));
  });

  it('renders proposed actions only when the proposals plugin is enabled', () => {
    expect(register().investigation.renderProposedActions).toBeUndefined();

    jest.clearAllMocks();

    expect(register({ proposals: {} }).investigation.renderProposedActions).toEqual(
      expect.any(Function)
    );
  });

  it('keeps the shared investigations QueryClient active even when CasesContext mounts its own QueryClientProvider', async () => {
    const casesInternalQueryClient = new QueryClient();
    const FakeCasesContext: React.FC<{ children?: React.ReactNode }> = ({ children }) =>
      React.createElement(QueryClientProvider, { client: casesInternalQueryClient }, children);

    const cases = {
      ui: {
        getCasesContext: () => FakeCasesContext,
      },
      helpers: {
        canUseCases: () => ({ all: true, read: true, create: true, createComment: true }),
      },
    } as unknown as CasesPublicStart;

    const { investigation } = register({ cases });
    const { Provider } = await investigation.loadDetailsFlyoutContext();
    const sharedClient = await getSharedInvestigationsQueryClient();

    let observedClient: QueryClient | undefined;
    const Probe = () => {
      observedClient = useQueryClient();
      return null;
    };

    render(React.createElement(Provider, null, React.createElement(Probe)));

    expect(observedClient).toBe(sharedClient);
    expect(observedClient).not.toBe(casesInternalQueryClient);
  });
});
