/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { HttpPresetFlyout, useHttpPresetFlyout } from './http_preset_flyout';
import { getHttpPreset } from './http_presets';
import {
  mockKibanaServices,
  renderWithProviders,
} from '../../../data/sandbox_connectors/test_utils';

jest.mock('../../../hooks/use_kibana', () => ({ useKibana: jest.fn() }));

const rootly = getHttpPreset('nightshift-http-rootly')!;

const setup = () => {
  const services = mockKibanaServices();
  const post = jest.fn().mockResolvedValue({ id: 'new-id', name: 'Rootly' });
  Object.assign(services.http, { post });
  const onClose = jest.fn();
  const onCreated = jest.fn();
  renderWithProviders(<HttpPresetFlyout preset={rootly} onClose={onClose} onCreated={onCreated} />);
  return { ...services, post, onClose, onCreated };
};

describe('useHttpPresetFlyout', () => {
  const Harness = ({ presetId }: { presetId: string }) => {
    const { openPreset, presetFlyout } = useHttpPresetFlyout();
    return (
      <>
        <button
          type="button"
          onClick={() => openPreset(getHttpPreset(presetId)!)}
          data-test-subj="open"
        />
        {presetFlyout}
      </>
    );
  };

  it.each([
    ['nightshift-http-rootly', 'rootly', 'Rootly'],
    ['nightshift-http-pagerduty', 'pagerduty', 'PagerDuty'],
  ])(
    'starts the first scan of the %s preset once, after the connector is created',
    async (presetId, source, name) => {
      const services = mockKibanaServices();
      Object.assign(services.http, {
        post: jest.fn().mockResolvedValue({ id: 'new-id', name }),
      });
      renderWithProviders(<Harness presetId={presetId} />);

      fireEvent.click(screen.getByTestId('open'));
      fireEvent.change(await screen.findByTestId(`${presetId}-apiKey`), {
        target: { value: 'secret-key' },
      });
      fireEvent.click(screen.getByTestId(`${presetId}-save`));

      await waitFor(() =>
        expect(services.fetch).toHaveBeenCalledWith(
          'POST /internal/nightshift/sources/{source}/_scan',
          {
            params: { path: { source }, body: { connector_id: 'new-id' } },
            signal: null,
          }
        )
      );
      expect(
        services.fetch.mock.calls.filter(
          ([endpoint]) => endpoint.includes('_scan') && endpoint.startsWith('POST')
        )
      ).toHaveLength(1);
    }
  );

  it('starts no scan when the connector could not be created', async () => {
    const services = mockKibanaServices();
    const post = jest.fn().mockRejectedValue(new Error('nope'));
    Object.assign(services.http, { post });
    renderWithProviders(<Harness presetId="nightshift-http-rootly" />);

    fireEvent.click(screen.getByTestId('open'));
    fireEvent.change(await screen.findByTestId('nightshift-http-rootly-apiKey'), {
      target: { value: 'secret-key' },
    });
    fireEvent.click(screen.getByTestId('nightshift-http-rootly-save'));

    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(
      services.fetch.mock.calls.filter(([endpoint]) => endpoint.startsWith('POST'))
    ).toHaveLength(0);
  });
});

describe('HttpPresetFlyout', () => {
  it('asks only for a name, prefilled, and the API key, with a link to create one', () => {
    setup();

    expect(screen.getByTestId('nightshift-http-rootly-name')).toHaveValue('Rootly');
    expect(screen.getByTestId('nightshift-http-rootly-apiKey')).toHaveAttribute('type', 'password');
    expect(screen.getByRole('link', { name: /Rootly API documentation/ })).toHaveAttribute(
      'href',
      rootly.keyHelpUrl
    );
  });

  it('requires the API key before creating anything', async () => {
    const { post, onCreated } = setup();

    fireEvent.click(screen.getByTestId('nightshift-http-rootly-save'));

    expect(await screen.findByText('Enter the API key.')).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
    expect(onCreated).not.toHaveBeenCalled();
  });

  it('creates an HTTP connector with the key in a secret header', async () => {
    const { post, onCreated, onClose } = setup();

    fireEvent.change(screen.getByTestId('nightshift-http-rootly-apiKey'), {
      target: { value: 'secret-key' },
    });
    fireEvent.click(screen.getByTestId('nightshift-http-rootly-save'));

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith({ id: 'new-id', name: 'Rootly' }));
    expect(post).toHaveBeenCalledWith('/api/actions/connector', expect.any(Object));
    const body = JSON.parse(post.mock.calls[0][1].body);
    expect(body).toEqual(
      expect.objectContaining({
        name: 'Rootly',
        connector_type_id: '.http',
        secrets: { secretHeaders: { Authorization: 'Bearer secret-key' } },
      })
    );
    expect(JSON.stringify(body.config)).not.toContain('secret-key');
    expect(onClose).toHaveBeenCalled();
  });

  it('keeps the form open and shows an error when the connector cannot be created', async () => {
    const { post, toasts, onClose } = setup();
    post.mockRejectedValueOnce(new Error('Forbidden'));

    fireEvent.change(screen.getByTestId('nightshift-http-rootly-apiKey'), {
      target: { value: 'secret-key' },
    });
    fireEvent.click(screen.getByTestId('nightshift-http-rootly-save'));

    await waitFor(() => expect(toasts.addError).toHaveBeenCalled());
    expect(onClose).not.toHaveBeenCalled();
  });
});
