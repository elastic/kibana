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
import { useInvestigation } from '../../../../investigations/hooks/use_investigation';
import { useUpdateInvestigationTags } from '../../../../investigations/hooks/use_investigations_api';
import { useCanManageInvestigations } from '../../../../investigations/hooks/use_can_manage_investigations';
import { InvestigationTagsEditor } from './tags_editor';

jest.mock('../../../../investigations/hooks/use_investigation');
jest.mock('../../../../investigations/hooks/use_investigations_api');
jest.mock('../../../../investigations/hooks/use_can_manage_investigations');
jest.mock('@kbn/kibana-react-plugin/public', () => ({
  useKibana: () => ({
    services: {
      http: { get: jest.fn().mockResolvedValue({ tags: [], truncated: false }) },
      notifications: { toasts: { addDanger: jest.fn() } },
    },
  }),
}));

const mockUseInvestigation = useInvestigation as jest.Mock;
const mockUseUpdate = useUpdateInvestigationTags as jest.Mock;
const mockCanManage = useCanManageInvestigations as jest.Mock;

const renderEditor = () =>
  render(
    <EuiProvider>
      <I18nProvider>
        <QueryClientProvider client={new QueryClient()}>
          <InvestigationTagsEditor conversationId="c1" />
        </QueryClientProvider>
      </I18nProvider>
    </EuiProvider>
  );

describe('InvestigationTagsEditor', () => {
  const mutateAsync = jest.fn().mockResolvedValue({});

  beforeEach(() => {
    jest.clearAllMocks();
    mutateAsync.mockResolvedValue({});
    mockCanManage.mockReturnValue(true);
    mockUseUpdate.mockReturnValue({ mutateAsync, isLoading: false });
    mockUseInvestigation.mockReturnValue({
      data: {
        metadata: {
          tags: ['service:eis-serve'],
          suggested_tags: ['team:streams'],
          tag_evidence: ['team:streams <- github fleet-server catalog owner'],
        },
      },
    });
  });

  it('shows applied tags and suggested ones separately', () => {
    renderEditor();

    expect(screen.getByTestId('investigationTag-service:eis-serve')).toBeInTheDocument();
    expect(screen.getByTestId('investigationSuggestedTag-team:streams')).toBeInTheDocument();
  });

  it('adds a suggested tag when it is clicked', async () => {
    renderEditor();

    fireEvent.click(screen.getByLabelText('Add suggested tag team:streams'));

    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({
        investigationId: 'c1',
        body: { add: ['team:streams'] },
      })
    );
  });

  it('dismisses a suggested tag with its cross', async () => {
    renderEditor();

    fireEvent.click(screen.getByLabelText('Dismiss suggested tag team:streams'));

    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({
        investigationId: 'c1',
        body: { remove: ['team:streams'] },
      })
    );
  });

  it('removes a tag with its cross', async () => {
    renderEditor();

    fireEvent.click(screen.getByLabelText('Remove tag service:eis-serve'));

    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({
        investigationId: 'c1',
        body: { remove: ['service:eis-serve'] },
      })
    );
  });

  it('adds any tag typed in, not only team and service ones', async () => {
    renderEditor();

    fireEvent.click(screen.getByTestId('investigationTagsAdd'));
    const input = screen.getByLabelText('New tag');
    fireEvent.change(input, { target: { value: 'Payments incident' } });
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });

    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({
        investigationId: 'c1',
        body: { add: ['Payments incident'] },
      })
    );
  });

  it('shows a dash for a reader when there are no tags', () => {
    mockCanManage.mockReturnValue(false);
    mockUseInvestigation.mockReturnValue({ data: { metadata: {} } });

    renderEditor();

    expect(screen.getByText('—')).toBeInTheDocument();
    expect(screen.queryByTestId('investigationTagsAdd')).not.toBeInTheDocument();
  });
});
