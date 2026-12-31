/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { TailSamplingResponse } from '@kbn/apm-api-shared';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import * as fetcherHooks from '../../../../hooks/use_fetcher';
import { FETCH_STATUS } from '../../../../hooks/use_fetcher';
import { callApmApi } from '../../../../services/rest/create_call_apm_api';
import { TailBasedSamplingSettings } from '.';

jest.mock('../../../../services/rest/create_call_apm_api', () => ({
  callApmApi: jest.fn(),
}));

let mockFlagEnabled = true;
let mockCanSave = true;
const mockToasts = {
  addSuccess: jest.fn(),
  addInfo: jest.fn(),
  addWarning: jest.fn(),
  addDanger: jest.fn(),
};

jest.mock('../../../../context/apm_plugin/use_apm_plugin_context', () => ({
  useApmPluginContext: () => ({
    core: {
      featureFlags: {
        useBooleanValue: (key: string, fallback: boolean) =>
          key === 'apm.managedTailSamplingEnabled' ? mockFlagEnabled : fallback,
      },
      notifications: { toasts: mockToasts },
      application: { capabilities: { apm: { 'settings:save': mockCanSave } } },
    },
  }),
}));

const mockCallApmApi = callApmApi as jest.MockedFunction<typeof callApmApi>;
const refetch = jest.fn();

const notSaved: TailSamplingResponse = {
  saved: false,
  enabled: false,
  processor: 'tail_sampling',
  config: { policies: [] },
  hash: null,
};

const savedAndEnabled: TailSamplingResponse = {
  saved: true,
  enabled: true,
  processor: 'tail_sampling',
  config: {
    policies: [
      { name: 'keep-errors', type: 'status_code', status_code: { status_codes: ['ERROR'] } },
      { name: 'keep-slow', type: 'latency', latency: { threshold_ms: 2000 } },
      {
        name: 'sample-the-rest',
        type: 'probabilistic',
        probabilistic: { sampling_percentage: 10 },
      },
    ],
  },
  hash: 'abc',
  policyState: 'synced',
  version: 'WzEsMV0=',
  updatedBy: 'elastic',
  updatedAt: '2026-12-16T19:50:06.974Z',
};

function mockFetch(status: FETCH_STATUS, data?: TailSamplingResponse) {
  jest
    .spyOn(fetcherHooks, 'useFetcher')
    .mockReturnValue({ status, data, refetch } as unknown as ReturnType<
      typeof fetcherHooks.useFetcher
    >);
}

const renderPage = () =>
  render(
    <IntlProvider locale="en">
      <TailBasedSamplingSettings />
    </IntlProvider>
  );

const getSwitch = () => screen.getByRole('switch');

// Clicks a policy's delete icon. Only the last saved policy asks for confirmation.
const deletePolicy = (index: number) => {
  fireEvent.click(screen.getAllByTestId('apmTailBasedSamplingDeletePolicyButton')[index]);
};

describe('TailBasedSamplingSettings', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockFlagEnabled = true;
    mockCanSave = true;
  });

  it('renders nothing when apm.managedTailSamplingEnabled is off', () => {
    mockFlagEnabled = false;
    mockFetch(FETCH_STATUS.NOT_INITIATED);

    const { container } = renderPage();

    expect(container).toBeEmptyDOMElement();
  });

  it('shows a spinner while loading', () => {
    mockFetch(FETCH_STATUS.LOADING);

    renderPage();

    expect(screen.getByTestId('apmTailBasedSamplingLoading')).toBeInTheDocument();
  });

  it('shows an error callout when loading fails', () => {
    mockFetch(FETCH_STATUS.FAILURE);

    renderPage();

    expect(screen.getByTestId('apmTailBasedSamplingLoadError')).toBeInTheDocument();
  });

  describe('when nothing is saved', () => {
    beforeEach(() => mockFetch(FETCH_STATUS.SUCCESS, notSaved));

    it('shows the empty state', () => {
      renderPage();

      expect(screen.getByTestId('apmTailBasedSamplingEmptyState')).toBeInTheDocument();
      expect(screen.getByTestId('apmTailBasedSamplingPoliciesTitle')).toHaveTextContent(
        'Sampling policies (0)'
      );
      expect(screen.getByTestId('apmTailBasedSamplingStatusOff')).toBeInTheDocument();
    });

    it('disables the switch', () => {
      renderPage();

      expect(getSwitch()).toBeDisabled();
    });

    it('loads the recommended policies as unsaved changes', () => {
      renderPage();

      fireEvent.click(screen.getByTestId('apmTailBasedSamplingUseRecommendedButton'));

      expect(screen.queryByTestId('apmTailBasedSamplingEmptyState')).not.toBeInTheDocument();
      expect(screen.getAllByTestId('apmTailBasedSamplingPolicyRow')).toHaveLength(3);
      expect(screen.getByTestId('apmTailBasedSamplingStatusEditing')).toBeInTheDocument();
      expect(screen.getByTestId('apmTailBasedSamplingBottomBar')).toBeInTheDocument();
    });

    it('goes back to the empty state on Cancel', () => {
      renderPage();

      fireEvent.click(screen.getByTestId('apmTailBasedSamplingUseRecommendedButton'));
      fireEvent.click(screen.getByTestId('apmTailBasedSamplingCancelButton'));

      expect(screen.getByTestId('apmTailBasedSamplingEmptyState')).toBeInTheDocument();
      expect(screen.queryByTestId('apmTailBasedSamplingBottomBar')).not.toBeInTheDocument();
    });

    it('asks before the first save, and keeps the draft on Cancel', () => {
      renderPage();

      fireEvent.click(screen.getByTestId('apmTailBasedSamplingUseRecommendedButton'));
      fireEvent.click(screen.getByTestId('apmTailBasedSamplingApplyButton'));

      expect(screen.getByTestId('apmTailBasedSamplingEnableModal')).toBeInTheDocument();
      expect(mockCallApmApi).not.toHaveBeenCalled();

      fireEvent.click(screen.getByTestId('confirmModalCancelButton'));

      expect(screen.queryByTestId('apmTailBasedSamplingEnableModal')).not.toBeInTheDocument();
      expect(mockCallApmApi).not.toHaveBeenCalled();
      expect(screen.getAllByTestId('apmTailBasedSamplingPolicyRow')).toHaveLength(3);
      expect(screen.getByTestId('apmTailBasedSamplingBottomBar')).toBeInTheDocument();
    });

    it('goes back to the empty state when every unsaved policy is deleted', () => {
      renderPage();

      fireEvent.click(screen.getByTestId('apmTailBasedSamplingUseRecommendedButton'));
      deletePolicy(0);
      deletePolicy(0);
      deletePolicy(0);

      expect(screen.getByTestId('apmTailBasedSamplingEmptyState')).toBeInTheDocument();
      expect(screen.queryByTestId('apmTailBasedSamplingBottomBar')).not.toBeInTheDocument();
      // Nothing was saved, so there is nothing to turn off.
      expect(mockCallApmApi).not.toHaveBeenCalled();
    });

    it('saves the recommended policies once the user confirms', async () => {
      mockCallApmApi.mockResolvedValueOnce({
        ...savedAndEnabled,
        updatedAt: '2026-12-18T10:00:00.000Z',
      });
      renderPage();

      fireEvent.click(screen.getByTestId('apmTailBasedSamplingUseRecommendedButton'));
      fireEvent.click(screen.getByTestId('apmTailBasedSamplingApplyButton'));
      fireEvent.click(screen.getByTestId('confirmModalConfirmButton'));

      await waitFor(() =>
        expect(screen.getByTestId('apmTailBasedSamplingStatusOn')).toBeInTheDocument()
      );
      expect(mockCallApmApi).toHaveBeenCalledWith(
        'PUT /internal/tail_sampling',
        expect.objectContaining({
          params: {
            body: expect.objectContaining({
              processor: 'tail_sampling',
              config: { policies: expect.any(Array) },
            }),
          },
        })
      );
      // Nothing was saved before, so there is no version to send.
      const [, options] = mockCallApmApi.mock.calls[0] as unknown as [
        string,
        { params: { body: Record<string, unknown> } },
      ];
      expect(options.params.body).not.toHaveProperty('version');
      expect(screen.queryByTestId('apmTailBasedSamplingBottomBar')).not.toBeInTheDocument();
      expect(screen.queryByTestId('apmTailBasedSamplingEnableModal')).not.toBeInTheDocument();
    });
  });

  describe('when a config is saved and sampling is off', () => {
    beforeEach(() => mockFetch(FETCH_STATUS.SUCCESS, { ...savedAndEnabled, enabled: false }));

    it('shows the policies but does not allow editing them', () => {
      renderPage();

      expect(screen.getAllByTestId('apmTailBasedSamplingPolicyRow')).toHaveLength(3);
      screen
        .getAllByTestId('apmTailBasedSamplingDeletePolicyButton')
        .forEach((button) => expect(button).toBeDisabled());
      expect(screen.getByTestId('apmTailBasedSamplingAddCustomPolicyButton')).toBeDisabled();
      expect(screen.queryByTestId('apmTailBasedSamplingBottomBar')).not.toBeInTheDocument();
    });

    it('still allows turning sampling back on', () => {
      renderPage();

      expect(getSwitch()).not.toBeDisabled();
      expect(getSwitch()).not.toBeChecked();
    });
  });

  describe('when a config is saved and enabled', () => {
    beforeEach(() => mockFetch(FETCH_STATUS.SUCCESS, savedAndEnabled));

    it('shows the saved policies and who saved them', () => {
      renderPage();

      expect(screen.getByTestId('apmTailBasedSamplingStatusOn')).toBeInTheDocument();
      expect(screen.getAllByTestId('apmTailBasedSamplingPolicyRow')).toHaveLength(3);
      expect(screen.getByTestId('apmTailBasedSamplingSavedStatus')).toHaveTextContent('Applied');
      expect(screen.getByTestId('apmTailBasedSamplingSavedStatus')).toHaveTextContent('by elastic');
      expect(getSwitch()).toBeChecked();
      expect(screen.queryByTestId('apmTailBasedSamplingEmptyState')).not.toBeInTheDocument();
    });

    it('disables sampling and updates the page from the response', async () => {
      mockCallApmApi.mockResolvedValueOnce({ ...savedAndEnabled, enabled: false });
      renderPage();

      fireEvent.click(getSwitch());

      await waitFor(() =>
        expect(screen.getByTestId('apmTailBasedSamplingStatusOff')).toBeInTheDocument()
      );
      expect(mockCallApmApi).toHaveBeenCalledWith('POST /internal/tail_sampling/_disable', {
        signal: null,
      });
      expect(getSwitch()).not.toBeChecked();
      expect(mockToasts.addSuccess).toHaveBeenCalled();
      // The policies are kept.
      expect(screen.getAllByTestId('apmTailBasedSamplingPolicyRow')).toHaveLength(3);
    });

    it('warns instead of confirming when disabling saved but could not be applied', async () => {
      mockCallApmApi.mockResolvedValueOnce({
        ...savedAndEnabled,
        enabled: false,
        policyState: 'failed',
      });
      renderPage();

      fireEvent.click(getSwitch());

      await waitFor(() => expect(mockToasts.addWarning).toHaveBeenCalled());
      expect(mockToasts.addSuccess).not.toHaveBeenCalled();
      expect(screen.getByTestId('apmTailBasedSamplingSavedStatus')).toHaveTextContent(
        'Failed to apply'
      );
    });

    it('says the change is being applied when it is still pending', async () => {
      mockCallApmApi.mockResolvedValueOnce({ ...savedAndEnabled, policyState: 'pending' });
      renderPage();

      deletePolicy(0);
      fireEvent.click(screen.getByTestId('apmTailBasedSamplingApplyButton'));

      await waitFor(() => expect(mockToasts.addInfo).toHaveBeenCalled());
      expect(mockToasts.addSuccess).not.toHaveBeenCalled();
    });

    it('reloads the settings when disabling hits a conflict', async () => {
      mockCallApmApi.mockRejectedValueOnce({ body: { statusCode: 409 } });
      renderPage();

      fireEvent.click(getSwitch());

      await waitFor(() => expect(mockToasts.addWarning).toHaveBeenCalled());
      expect(refetch).toHaveBeenCalled();
      expect(screen.getByTestId('apmTailBasedSamplingStatusOn')).toBeInTheDocument();
    });

    it('shows an error toast when disabling fails', async () => {
      mockCallApmApi.mockRejectedValueOnce({ body: { statusCode: 500, message: 'boom' } });
      renderPage();

      fireEvent.click(getSwitch());

      await waitFor(() =>
        expect(mockToasts.addDanger).toHaveBeenCalledWith(expect.objectContaining({ text: 'boom' }))
      );
      expect(refetch).not.toHaveBeenCalled();
    });

    it('disables the switch without permission to change APM settings', () => {
      mockCanSave = false;
      renderPage();

      expect(getSwitch()).toBeDisabled();
    });

    it('deletes without asking while other policies remain, as an unsaved change', () => {
      renderPage();

      deletePolicy(0);

      expect(
        screen.queryByTestId('apmTailBasedSamplingDeleteLastPolicyModal')
      ).not.toBeInTheDocument();
      expect(screen.getAllByTestId('apmTailBasedSamplingPolicyRow')).toHaveLength(2);
      expect(screen.getByTestId('apmTailBasedSamplingBottomBar')).toBeInTheDocument();
      expect(mockCallApmApi).not.toHaveBeenCalled();
    });

    it('asks before deleting the last policy, and keeps it on Cancel', () => {
      renderPage();

      deletePolicy(0);
      deletePolicy(0);
      deletePolicy(0);
      expect(screen.getByTestId('apmTailBasedSamplingDeleteLastPolicyModal')).toHaveTextContent(
        'sample-the-rest is your last policy. Deleting it can’t be undone, and all traces will be kept.'
      );

      fireEvent.click(screen.getByTestId('confirmModalCancelButton'));

      expect(
        screen.queryByTestId('apmTailBasedSamplingDeleteLastPolicyModal')
      ).not.toBeInTheDocument();
      expect(screen.getAllByTestId('apmTailBasedSamplingPolicyRow')).toHaveLength(1);
      expect(mockCallApmApi).not.toHaveBeenCalled();
    });

    it('turns sampling off and shows the empty state when the last policy is deleted', async () => {
      mockCallApmApi.mockResolvedValueOnce(notSaved);
      renderPage();

      deletePolicy(0);
      deletePolicy(0);
      deletePolicy(0);
      expect(screen.getByTestId('apmTailBasedSamplingDeleteLastPolicyModal')).toHaveTextContent(
        'Sampling will be turned off automatically.'
      );
      fireEvent.click(screen.getByTestId('confirmModalConfirmButton'));

      await waitFor(() =>
        expect(screen.getByTestId('apmTailBasedSamplingEmptyState')).toBeInTheDocument()
      );
      expect(mockCallApmApi).toHaveBeenCalledWith('DELETE /internal/tail_sampling', {
        signal: null,
        params: { query: { version: savedAndEnabled.version } },
      });
      expect(mockToasts.addSuccess).toHaveBeenCalled();
      expect(screen.queryByTestId('apmTailBasedSamplingBottomBar')).not.toBeInTheDocument();
      expect(screen.getByTestId('apmTailBasedSamplingStatusOff')).toBeInTheDocument();
    });

    it('keeps the policies and warns when sampling could not be turned off', async () => {
      mockCallApmApi.mockResolvedValueOnce({
        ...savedAndEnabled,
        enabled: false,
        policyState: 'failed',
      });
      renderPage();

      deletePolicy(0);
      deletePolicy(0);
      deletePolicy(0);
      fireEvent.click(screen.getByTestId('confirmModalConfirmButton'));

      await waitFor(() => expect(mockToasts.addWarning).toHaveBeenCalled());
      expect(mockToasts.addSuccess).not.toHaveBeenCalled();
      expect(screen.getAllByTestId('apmTailBasedSamplingPolicyRow')).toHaveLength(3);
      expect(screen.getByTestId('apmTailBasedSamplingStatusOff')).toBeInTheDocument();
    });

    it('warns that sampling is still on when a newer save won during the delete', async () => {
      mockCallApmApi.mockResolvedValueOnce({ ...savedAndEnabled, version: 'newer' });
      renderPage();

      deletePolicy(0);
      deletePolicy(0);
      deletePolicy(0);
      fireEvent.click(screen.getByTestId('confirmModalConfirmButton'));

      await waitFor(() =>
        expect(mockToasts.addWarning).toHaveBeenCalledWith(
          expect.stringContaining('Sampling is still on with their policies')
        )
      );
      expect(mockToasts.addSuccess).not.toHaveBeenCalled();
      expect(screen.getByTestId('apmTailBasedSamplingStatusOn')).toBeInTheDocument();
    });

    it('does not claim the newer policies run when applying them again failed', async () => {
      mockCallApmApi.mockResolvedValueOnce({
        ...savedAndEnabled,
        version: 'newer',
        policyState: 'failed',
      });
      renderPage();

      deletePolicy(0);
      deletePolicy(0);
      deletePolicy(0);
      fireEvent.click(screen.getByTestId('confirmModalConfirmButton'));

      await waitFor(() =>
        expect(mockToasts.addWarning).toHaveBeenCalledWith(
          expect.objectContaining({
            text: expect.stringContaining('could not be applied'),
          })
        )
      );
      expect(mockToasts.addWarning).not.toHaveBeenCalledWith(
        expect.stringContaining('Sampling is still on with their policies')
      );
      expect(mockToasts.addSuccess).not.toHaveBeenCalled();
    });

    it('sends the cleared config version on the next first save', async () => {
      mockCallApmApi
        .mockResolvedValueOnce({ ...notSaved, version: 'cleared' })
        .mockResolvedValueOnce(savedAndEnabled);
      renderPage();

      deletePolicy(0);
      deletePolicy(0);
      deletePolicy(0);
      fireEvent.click(screen.getByTestId('confirmModalConfirmButton'));
      await waitFor(() =>
        expect(screen.getByTestId('apmTailBasedSamplingEmptyState')).toBeInTheDocument()
      );

      fireEvent.click(screen.getByTestId('apmTailBasedSamplingUseRecommendedButton'));
      fireEvent.click(screen.getByTestId('apmTailBasedSamplingApplyButton'));
      fireEvent.click(screen.getByTestId('confirmModalConfirmButton'));

      await waitFor(() =>
        expect(mockCallApmApi).toHaveBeenLastCalledWith(
          'PUT /internal/tail_sampling',
          expect.objectContaining({
            params: { body: expect.objectContaining({ version: 'cleared' }) },
          })
        )
      );
    });

    it('blocks edits while Apply is in flight', async () => {
      let resolveSave: (value: TailSamplingResponse) => void = () => {};
      mockCallApmApi.mockReturnValueOnce(
        new Promise<TailSamplingResponse>((resolve) => {
          resolveSave = resolve;
        }) as ReturnType<typeof callApmApi>
      );
      renderPage();

      deletePolicy(0);
      fireEvent.click(screen.getByTestId('apmTailBasedSamplingApplyButton'));

      await waitFor(() =>
        screen
          .getAllByTestId('apmTailBasedSamplingDeletePolicyButton')
          .forEach((button) => expect(button).toBeDisabled())
      );
      expect(screen.getByTestId('apmTailBasedSamplingAddCustomPolicyButton')).toBeDisabled();

      resolveSave({
        ...savedAndEnabled,
        config: { policies: savedAndEnabled.config.policies.slice(1) },
      });

      await waitFor(() =>
        expect(screen.queryByTestId('apmTailBasedSamplingBottomBar')).not.toBeInTheDocument()
      );
      screen
        .getAllByTestId('apmTailBasedSamplingDeletePolicyButton')
        .forEach((button) => expect(button).not.toBeDisabled());
    });

    it('drops the draft and reloads when applying hits a conflict', async () => {
      mockCallApmApi.mockRejectedValueOnce({ body: { statusCode: 409 } });
      renderPage();

      deletePolicy(0);
      fireEvent.click(screen.getByTestId('apmTailBasedSamplingApplyButton'));

      await waitFor(() => expect(mockToasts.addWarning).toHaveBeenCalled());
      expect(refetch).toHaveBeenCalled();
      // The saved policies are shown again, not the draft.
      expect(screen.queryByTestId('apmTailBasedSamplingBottomBar')).not.toBeInTheDocument();
      expect(screen.getAllByTestId('apmTailBasedSamplingPolicyRow')).toHaveLength(3);
    });

    it('sends the stored version when applying edits', async () => {
      mockCallApmApi.mockResolvedValueOnce(savedAndEnabled);
      renderPage();

      deletePolicy(0);
      expect(screen.getAllByTestId('apmTailBasedSamplingPolicyRow')).toHaveLength(2);

      fireEvent.click(screen.getByTestId('apmTailBasedSamplingApplyButton'));

      // Sampling is already on, so there is nothing to confirm.
      expect(screen.queryByTestId('apmTailBasedSamplingEnableModal')).not.toBeInTheDocument();
      await waitFor(() => expect(mockCallApmApi).toHaveBeenCalled());
      expect(mockCallApmApi).toHaveBeenCalledWith(
        'PUT /internal/tail_sampling',
        expect.objectContaining({
          params: {
            body: expect.objectContaining({
              version: savedAndEnabled.version,
              config: { policies: savedAndEnabled.config.policies.slice(1) },
            }),
          },
        })
      );
    });
  });
});
