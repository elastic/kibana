/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { coreMock, scopedHistoryMock } from '@kbn/core/public/mocks';
import { I18nProvider } from '@kbn/i18n-react';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { MemoryRouter, Route } from '@kbn/shared-ux-router';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { AI_INDEX_INTERNAL_API_VERSION, DREAMING_TEMPLATES_PATH } from '../../../common/constants';
import { CONTEXT_ENGINE_APP_ID } from '../../../common/features';
import { AI_INDEX_CREATED_LOCATION_STATE } from '../ai_index_created_location_state';
import { CONTEXT_ENGINE_PATHS, getAiIndexDreamingTemplatePath } from '../paths';
import { createAppChromeMock } from '../test_utils/app_chrome_mock';
import { useMemoryEnabled } from '../hooks/use_memory_enabled';
import { DreamingTemplatePage } from './dreaming_template_page';

jest.mock('../hooks/use_memory_enabled', () => ({ useMemoryEnabled: jest.fn() }));

const SUPPORT = {
  id: 'customer_support',
  name: 'Customer support',
  description: 'Tickets and docs.',
  summary: 'Customer support knowledge base.',
  rationale: 'Support knowledge centers on issues.',
  dreaming: {
    instructions: 'Record confirmed fixes.',
    facts: [{ type: 'solution', description: 'A confirmed fix.' }],
    entities: {
      nodes: [{ type: 'issue', description: 'A known problem.', attributes: ['severity'] }],
    },
  },
};

const LEGAL = {
  id: 'legal_assistant',
  name: 'Legal assistant',
  description: 'Contracts.',
  summary: 'Legal knowledge.',
  rationale: 'Rules and the documents that apply them.',
  dreaming: {
    instructions: 'Record obligations.',
    facts: [{ type: 'obligation' }],
    entities: { nodes: [{ type: 'contract' }] },
  },
};

const renderPage = ({ loadError }: { loadError?: Error } = {}) => {
  const services = coreMock.createStart();
  if (loadError) {
    services.http.get.mockRejectedValue(loadError);
  } else {
    services.http.get.mockImplementation((async (path: string) => {
      if (path === DREAMING_TEMPLATES_PATH) return { templates: [SUPPORT, LEGAL] };
      throw new Error(`unexpected ${path}`);
    }) as typeof services.http.get);
  }
  services.http.put.mockResolvedValue({ dreaming: { enabled: true } });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    services.chrome.withProvider(
      <I18nProvider>
        <EuiProvider>
          <KibanaContextProvider
            services={{
              ...services,
              history: scopedHistoryMock.create(),
              appChrome: createAppChromeMock(),
            }}
          >
            <QueryClientProvider client={queryClient}>
              <MemoryRouter initialEntries={[getAiIndexDreamingTemplatePath('tickets')]}>
                <Route
                  path={CONTEXT_ENGINE_PATHS.dreamingTemplate}
                  exact
                  component={DreamingTemplatePage}
                />
                <Route path={CONTEXT_ENGINE_PATHS.detail} exact>
                  <div data-test-subj="aiIndexDetailRoute" />
                </Route>
              </MemoryRouter>
            </QueryClientProvider>
          </KibanaContextProvider>
        </EuiProvider>
      </I18nProvider>
    )
  );
  return services;
};

const continuedToAiIndex = {
  path: '/ai_index/tickets',
  state: AI_INDEX_CREATED_LOCATION_STATE,
};

const pickExample = async () => {
  fireEvent.click(await screen.findByTestId('contextDreamingTemplateOption-customer_support'));
  await waitFor(() =>
    expect(screen.getByTestId('contextDreamingConfigFact-solution')).toBeInTheDocument()
  );
};

const putBody = (services: ReturnType<typeof renderPage>) =>
  JSON.parse(((services.http.put.mock.calls[0] as unknown[])[1] as { body: string }).body);

describe('DreamingTemplatePage', () => {
  beforeEach(() => {
    jest.mocked(useMemoryEnabled).mockReturnValue(true);
  });

  it('redirects to the AI index while memory is off', () => {
    jest.mocked(useMemoryEnabled).mockReturnValue(false);
    const services = renderPage();

    expect(screen.getByTestId('aiIndexDetailRoute')).toBeInTheDocument();
    expect(screen.queryByTestId('contextDreamingTemplatePage')).not.toBeInTheDocument();
    expect(services.http.get).not.toHaveBeenCalled();
  });

  it('lists the examples and Custom with nothing picked, then shows the picked example with entities on', async () => {
    const services = renderPage();

    expect(
      await screen.findByTestId('contextDreamingTemplateOption-legal_assistant')
    ).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('contextDreamingTemplateOption-customer_support')).toHaveAttribute(
      'aria-pressed',
      'false'
    );
    expect(screen.getByTestId('contextDreamingTemplateOption-custom')).toBeInTheDocument();
    expect(screen.queryByTestId('contextDreamingTemplateSummary')).toBeNull();
    expect(screen.getByTestId('contextDreamingTemplateSave')).toBeDisabled();

    await pickExample();
    expect(screen.getByTestId('contextDreamingTemplateOption-customer_support')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(screen.getByTestId('contextDreamingTemplateSummary')).toHaveValue(
      'Customer support knowledge base.'
    );
    expect(screen.getByTestId('contextDreamingConfigEntitiesSwitch')).toBeChecked();
    expect(screen.getByTestId('contextDreamingConfigEntity-issue')).toHaveTextContent('severity');
    expect(services.http.get).toHaveBeenCalledWith(
      DREAMING_TEMPLATES_PATH,
      expect.objectContaining({ version: AI_INDEX_INTERNAL_API_VERSION })
    );
  });

  it('shows an error callout when loading the examples fails', async () => {
    renderPage({ loadError: new Error('Boom') });

    expect(await screen.findByTestId('contextDreamingTemplatesError')).toHaveTextContent('Boom');
  });

  it('keeps an edited description until another example is picked', async () => {
    renderPage();
    await pickExample();

    fireEvent.change(screen.getByTestId('contextDreamingTemplateSummary'), {
      target: { value: 'Acme support.' },
    });
    expect(screen.getByTestId('contextDreamingTemplateSummary')).toHaveValue('Acme support.');

    fireEvent.click(screen.getByTestId('contextDreamingTemplateOption-legal_assistant'));
    await waitFor(() =>
      expect(screen.getByTestId('contextDreamingTemplateSummary')).toHaveValue('Legal knowledge.')
    );
    expect(screen.getByTestId('contextDreamingConfigFact-obligation')).toBeInTheDocument();
  });

  it('turns dreaming on with the example’s facts and entities', async () => {
    const services = renderPage();
    await pickExample();

    fireEvent.change(screen.getByTestId('contextDreamingTemplateSummary'), {
      target: { value: 'Acme customer support knowledge base.' },
    });
    fireEvent.click(screen.getByTestId('contextDreamingTemplateSave'));

    await waitFor(() =>
      expect(services.application.navigateToApp).toHaveBeenCalledWith(
        CONTEXT_ENGINE_APP_ID,
        continuedToAiIndex
      )
    );
    expect(services.http.put).toHaveBeenCalledWith(
      '/internal/context_engine/ai_index/tickets/dreaming',
      expect.objectContaining({ version: '1' })
    );
    expect(putBody(services)).toEqual({
      enabled: true,
      instructions: 'Acme customer support knowledge base.\n\nRecord confirmed fixes.',
      facts: SUPPORT.dreaming.facts,
      entities: SUPPORT.dreaming.entities,
      relationships: [],
    });
  });

  it('turns dreaming on with the facts only once entities are turned off', async () => {
    const services = renderPage();
    await pickExample();

    fireEvent.click(screen.getByTestId('contextDreamingConfigEntitiesSwitch'));
    expect(screen.queryByTestId('contextDreamingConfigEntities')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('contextDreamingTemplateSave'));

    await waitFor(() => expect(services.http.put).toHaveBeenCalled());
    expect(putBody(services)).toEqual(
      expect.objectContaining({ entities: null, relationships: [] })
    );
  });

  it('starts Custom empty, and turns dreaming on once a fact type is added', async () => {
    const services = renderPage();
    await pickExample();

    fireEvent.click(screen.getByTestId('contextDreamingTemplateOption-custom'));
    expect(screen.getByTestId('contextDreamingTemplateSummary')).toHaveValue('');
    expect(screen.getByTestId('contextDreamingConfigFacts-empty')).toBeInTheDocument();
    expect(screen.getByTestId('contextDreamingTemplateSave')).toBeDisabled();

    fireEvent.click(screen.getByTestId('contextDreamingConfigFacts-add'));
    fireEvent.change(screen.getByTestId('contextDreamingTypeModalName'), {
      target: { value: 'Incident Cause' },
    });
    fireEvent.click(screen.getByTestId('contextDreamingTypeModalSave'));
    expect(screen.getByTestId('contextDreamingConfigFact-incident_cause')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('contextDreamingTemplateSummary'), {
      target: { value: 'Incident reviews.' },
    });
    fireEvent.click(screen.getByTestId('contextDreamingTemplateSave'));

    await waitFor(() => expect(services.http.put).toHaveBeenCalled());
    expect(putBody(services)).toEqual({
      enabled: true,
      facts: [{ type: 'incident_cause' }],
      entities: null,
      instructions: 'Incident reviews.',
      relationships: [],
    });
  });

  it('stays on the page when saving fails', async () => {
    const services = renderPage();
    services.http.put.mockRejectedValue(new Error('Forbidden'));
    await pickExample();

    fireEvent.click(screen.getByTestId('contextDreamingTemplateSave'));

    await waitFor(() => expect(services.notifications.toasts.addError).toHaveBeenCalled());
    expect(services.application.navigateToApp).not.toHaveBeenCalled();
  });

  it('skips to the AI index without saving', async () => {
    const services = renderPage();

    fireEvent.click(await screen.findByTestId('contextDreamingTemplateSkip'));

    expect(services.http.put).not.toHaveBeenCalled();
    expect(services.application.navigateToApp).toHaveBeenCalledWith(
      CONTEXT_ENGINE_APP_ID,
      continuedToAiIndex
    );
  });
});
