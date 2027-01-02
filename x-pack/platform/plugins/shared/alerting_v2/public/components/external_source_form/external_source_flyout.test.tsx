/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import {
  ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_API_PATH,
  MAX_TAG_LENGTH,
  MAX_TAGS,
} from '@kbn/alerting-v2-constants';
import {
  MAX_DESCRIPTION_LENGTH,
  MAX_NAME_LENGTH,
  type ListExternalSourceTypesResponse,
} from '@kbn/alerting-v2-schemas';
import { CoreStart } from '@kbn/core-di-browser';
import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import { notificationServiceMock } from '@kbn/core-notifications-browser-mocks';
import type { ExternalSourceListItem } from '../../lib/external_sources/external_source_list_item';
import { createDiTestWrapper } from '../../test_utils/di_test_wrapper';
import { ExternalSourceFlyout } from './external_source_flyout';

const mockTypeAvailability: { data: ListExternalSourceTypesResponse } = {
  data: {
    inbound_events_enabled: true,
    types: [
      {
        type: 'datadog',
        connector_type_id: '.datadog',
        available: true,
        minimum_license_required: 'enterprise',
        checks: {
          connector_type_registered: true,
          enabled_in_config: true,
          enabled_in_license: true,
        },
      },
    ],
  },
};

const mockUseFetchExternalSourceTypes = jest.fn(
  (_options?: { enabled?: boolean }) => mockTypeAvailability
);

jest.mock('../../hooks/use_fetch_external_source_types', () => ({
  useFetchExternalSourceTypes: (options?: { enabled?: boolean }) =>
    mockUseFetchExternalSourceTypes(options),
}));

const ROTATE_TOKEN_PATH = '/internal/actions/connector/connector-1/_rotate_event_token';
const CREATED_SOURCE = { id: 'source-1', type: 'datadog', connector_id: 'connector-1' };
const INGEST_TOKEN = { ingest_token: 'secret-token' };

type User = ReturnType<typeof userEvent.setup>;

const EXISTING_SOURCE: ExternalSourceListItem = {
  id: 'source-1',
  name: 'Production Datadog',
  type: 'datadog',
  kind: 'alert',
  description: 'Owned by SRE',
  tags: ['prod'],
  routingTags: ['sre'],
  connectorId: 'connector-1',
};

const UPDATED_SOURCE = {
  id: 'source-1',
  type: 'datadog',
  kind: 'alert',
  connector_id: 'connector-1',
  metadata: { name: 'Datadog EU' },
};

const renderFlyout = (source?: ExternalSourceListItem) => {
  const http = httpServiceMock.createStartContract();
  const notifications = notificationServiceMock.createStartContract();
  const { Wrapper } = createDiTestWrapper((container) => {
    container.bind(CoreStart('http')).toConstantValue(http);
    container.bind(CoreStart('notifications')).toConstantValue(notifications);
  });
  const onClose = jest.fn();
  const onDone = jest.fn();

  render(<ExternalSourceFlyout source={source} onClose={onClose} onDone={onDone} />, {
    wrapper: Wrapper,
  });

  return { http, notifications, onClose, onDone };
};

const selectDatadog = async (user: User) => {
  const typeInput = screen.getByTestId('externalSourceTypeInput');
  await user.click(within(typeInput).getByTestId('comboBoxSearchInput'));
  await user.click(await screen.findByRole('option', { name: 'Datadog' }));
};

const fillForm = async (
  user: User,
  { name, description }: { name: string; description?: string }
) => {
  await selectDatadog(user);
  await user.type(screen.getByTestId('externalSourceNameInput'), name);
  if (description) {
    await user.type(screen.getByTestId('externalSourceDescriptionInput'), description);
  }
};

const getSubmitButton = () => screen.getByTestId('externalSourceSubmitButton');

const getComboBoxSearchInput = (testId: string) =>
  within(screen.getByTestId(testId)).getByTestId('comboBoxSearchInput');

const addComboBoxValues = async (user: User, testId: string, values: readonly string[]) => {
  const searchInput = getComboBoxSearchInput(testId);
  for (const value of values) {
    await user.click(searchInput);
    await user.paste(value);
    await user.keyboard('{Enter}');
  }
};

const clearComboBox = async (user: User, testId: string) => {
  await user.click(within(screen.getByTestId(testId)).getByTestId('comboBoxClearButton'));
};

// Tabbing out of a combo box lands on its own buttons, so blur by clicking outside the fields.
const blurField = async (user: User) => {
  await user.click(screen.getByTestId('externalSourceFlyoutTitle'));
};

const TAG_TOO_LONG_ERROR = `Each tag must be no longer than ${MAX_TAG_LENGTH} characters.`;

describe('ExternalSourceFlyout', () => {
  describe('validation', () => {
    it('keeps Connect disabled until the type and name are filled in', async () => {
      const user = userEvent.setup({ delay: null });
      renderFlyout();

      expect(getSubmitButton()).toBeDisabled();

      await selectDatadog(user);
      expect(getSubmitButton()).toBeDisabled();

      await user.type(screen.getByTestId('externalSourceNameInput'), 'Production Datadog');
      expect(getSubmitButton()).toBeEnabled();
    }, 30_000);

    it('disables Connect while the name is blank and enables it once a name is entered', async () => {
      const user = userEvent.setup({ delay: null });
      renderFlyout();

      await selectDatadog(user);
      const nameInput = screen.getByTestId('externalSourceNameInput');
      await user.type(nameInput, '   ');
      await user.tab();

      expect(await screen.findByText('Name is required.')).toBeInTheDocument();
      expect(getSubmitButton()).toBeDisabled();

      await user.type(nameInput, 'Production Datadog');
      await blurField(user);

      await waitFor(() => expect(screen.queryByText('Name is required.')).not.toBeInTheDocument());
      expect(getSubmitButton()).toBeEnabled();
    }, 30_000);

    it('disables Connect while the name is too long and enables it once shortened', async () => {
      const user = userEvent.setup({ delay: null });
      renderFlyout();
      const tooLongError = `Name must be ${MAX_NAME_LENGTH} characters or fewer.`;

      await selectDatadog(user);
      const nameInput = screen.getByTestId('externalSourceNameInput');
      await user.click(nameInput);
      await user.paste('a'.repeat(MAX_NAME_LENGTH + 1));
      await user.tab();

      expect(await screen.findByText(tooLongError)).toBeInTheDocument();
      expect(getSubmitButton()).toBeDisabled();

      await user.click(nameInput);
      await user.keyboard('{Backspace}');
      await blurField(user);

      await waitFor(() => expect(screen.queryByText(tooLongError)).not.toBeInTheDocument());
      expect(getSubmitButton()).toBeEnabled();
    }, 30_000);

    it('disables Connect while the description is too long and enables it once shortened', async () => {
      const user = userEvent.setup({ delay: null });
      renderFlyout();
      const tooLongError = `Description must be ${MAX_DESCRIPTION_LENGTH} characters or fewer.`;

      await fillForm(user, { name: 'Production Datadog' });
      const description = screen.getByTestId('externalSourceDescriptionInput');
      await user.click(description);
      await user.paste('a'.repeat(MAX_DESCRIPTION_LENGTH + 1));
      await user.tab();

      expect(await screen.findByText(tooLongError)).toBeInTheDocument();
      expect(getSubmitButton()).toBeDisabled();

      await user.click(description);
      await user.keyboard('{Backspace}');
      await blurField(user);

      await waitFor(() => expect(screen.queryByText(tooLongError)).not.toBeInTheDocument());
      expect(getSubmitButton()).toBeEnabled();
    }, 30_000);

    it('disables Connect and does not submit while a tag is too long', async () => {
      const user = userEvent.setup({ delay: null });
      const { http } = renderFlyout();

      await fillForm(user, { name: 'Production Datadog' });
      await addComboBoxValues(user, 'externalSourceTagsInput', [
        'prod',
        'sre',
        'a'.repeat(MAX_TAG_LENGTH + 1),
      ]);
      await blurField(user);

      expect(await screen.findByText(TAG_TOO_LONG_ERROR)).toBeInTheDocument();
      expect(getSubmitButton()).toBeDisabled();

      await user.click(getSubmitButton());
      expect(http.post).not.toHaveBeenCalled();

      await clearComboBox(user, 'externalSourceTagsInput');
      await blurField(user);

      await waitFor(() => expect(screen.queryByText(TAG_TOO_LONG_ERROR)).not.toBeInTheDocument());
      expect(getSubmitButton()).toBeEnabled();
    }, 30_000);

    it('disables Connect when there are too many tags', async () => {
      const user = userEvent.setup({ delay: null });
      renderFlyout();

      await fillForm(user, { name: 'Production Datadog' });
      await addComboBoxValues(
        user,
        'externalSourceTagsInput',
        Array.from({ length: MAX_TAGS + 1 }, (_, index) => `tag-${index}`)
      );
      await blurField(user);

      expect(await screen.findByText(`You can add up to ${MAX_TAGS} tags.`)).toBeInTheDocument();
      expect(getSubmitButton()).toBeDisabled();
    }, 30_000);

    it('disables Connect while a routing tag is too long and enables it once removed', async () => {
      const user = userEvent.setup({ delay: null });
      renderFlyout();

      await fillForm(user, { name: 'Production Datadog' });
      await addComboBoxValues(user, 'externalSourceRoutingTagsInput', [
        'a'.repeat(MAX_TAG_LENGTH + 1),
      ]);
      await blurField(user);

      expect(await screen.findByText(TAG_TOO_LONG_ERROR)).toBeInTheDocument();
      expect(getSubmitButton()).toBeDisabled();

      await clearComboBox(user, 'externalSourceRoutingTagsInput');
      await blurField(user);

      await waitFor(() => expect(screen.queryByText(TAG_TOO_LONG_ERROR)).not.toBeInTheDocument());
      expect(getSubmitButton()).toBeEnabled();
    }, 30_000);
  });

  it('loads the source types when connecting a new source', () => {
    renderFlyout();

    expect(mockUseFetchExternalSourceTypes).toHaveBeenLastCalledWith({ enabled: true });
  });

  it('disables the form while the source is being created', async () => {
    const user = userEvent.setup({ delay: null });
    const { http, onClose, onDone } = renderFlyout();
    let resolveCreate: (source: typeof CREATED_SOURCE) => void = () => {};
    http.post
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveCreate = resolve;
        })
      )
      .mockResolvedValueOnce(INGEST_TOKEN);

    await fillForm(user, { name: 'Production Datadog' });
    await user.click(getSubmitButton());

    await waitFor(() => expect(getSubmitButton()).toBeDisabled());
    expect(screen.getByTestId('externalSourceNameInput')).toBeDisabled();
    expect(screen.getByTestId('externalSourceCancelButton')).toBeDisabled();

    await user.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();

    resolveCreate(CREATED_SOURCE);

    expect(await screen.findByTestId('externalSourceIngestToken')).toHaveValue('secret-token');
    expect(onDone).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    await user.click(screen.getByTestId('externalSourceDoneButton'));

    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  }, 30_000);

  it('creates the source, mints the ingest token, and shows the credentials', async () => {
    const user = userEvent.setup({ delay: null });
    const { http, notifications, onClose, onDone } = renderFlyout();
    http.post.mockResolvedValueOnce(CREATED_SOURCE).mockResolvedValueOnce(INGEST_TOKEN);

    await fillForm(user, { name: 'Production Datadog', description: 'Owned by SRE' });
    await user.click(screen.getByTestId('externalSourceKindInput-signal'));
    const tagsInput = screen.getByTestId('externalSourceTagsInput');
    await user.type(within(tagsInput).getByTestId('comboBoxSearchInput'), 'prod{Enter}');
    await user.click(screen.getByTestId('externalSourceSubmitButton'));

    expect(await screen.findByTestId('externalSourceIngestToken')).toHaveValue('secret-token');
    expect(screen.getByTestId('externalSourceFlyoutTitle')).toHaveTextContent('Connect source');
    expect(screen.getByTestId('externalSourceWebhookUrl')).toHaveValue(
      '/api/actions/events/.datadog/connector-1'
    );
    expect(onDone).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(http.post).toHaveBeenCalledTimes(2);
    expect(http.post).toHaveBeenNthCalledWith(1, ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_API_PATH, {
      body: JSON.stringify({
        type: 'datadog',
        kind: 'signal',
        metadata: { name: 'Production Datadog', description: 'Owned by SRE', tags: ['prod'] },
      }),
    });
    expect(http.post).toHaveBeenNthCalledWith(2, ROTATE_TOKEN_PATH);
    expect(notifications.toasts.addError).not.toHaveBeenCalled();
    expect(notifications.toasts.addSuccess).toHaveBeenCalledWith(
      'Connected external source "Production Datadog"'
    );

    await user.click(screen.getByTestId('externalSourceDoneButton'));

    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  }, 30_000);

  it('sends routing tags for an alert source', async () => {
    const user = userEvent.setup({ delay: null });
    const { http, onDone } = renderFlyout();
    http.post.mockResolvedValueOnce(CREATED_SOURCE).mockResolvedValueOnce(INGEST_TOKEN);

    await fillForm(user, { name: 'Production Datadog' });
    const routingTagsInput = screen.getByTestId('externalSourceRoutingTagsInput');
    await user.type(within(routingTagsInput).getByTestId('comboBoxSearchInput'), 'sre{Enter}');
    await user.click(screen.getByTestId('externalSourceSubmitButton'));

    expect(await screen.findByTestId('externalSourceIngestToken')).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();
    expect(http.post).toHaveBeenNthCalledWith(1, ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_API_PATH, {
      body: JSON.stringify({
        type: 'datadog',
        kind: 'alert',
        metadata: { name: 'Production Datadog', routing_tags: ['sre'] },
      }),
    });
  }, 30_000);

  it('drops routing tags entered before switching to a signal source', async () => {
    const user = userEvent.setup({ delay: null });
    const { http, onDone } = renderFlyout();
    http.post.mockResolvedValueOnce(CREATED_SOURCE).mockResolvedValueOnce(INGEST_TOKEN);

    await fillForm(user, { name: 'Production Datadog' });
    const routingTagsInput = screen.getByTestId('externalSourceRoutingTagsInput');
    await user.type(within(routingTagsInput).getByTestId('comboBoxSearchInput'), 'sre{Enter}');
    await user.click(screen.getByTestId('externalSourceKindInput-signal'));
    await user.click(screen.getByTestId('externalSourceSubmitButton'));

    expect(await screen.findByTestId('externalSourceIngestToken')).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();
    expect(http.post).toHaveBeenNthCalledWith(1, ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_API_PATH, {
      body: JSON.stringify({
        type: 'datadog',
        kind: 'signal',
        metadata: { name: 'Production Datadog' },
      }),
    });
  }, 30_000);

  it('hides routing tags for a signal source', async () => {
    const user = userEvent.setup({ delay: null });
    renderFlyout();

    expect(screen.getByTestId('externalSourceRoutingTagsInput')).toBeInTheDocument();

    await user.click(screen.getByTestId('externalSourceKindInput-signal'));

    expect(screen.queryByTestId('externalSourceRoutingTagsInput')).not.toBeInTheDocument();
  });

  it('stays on the form and mints no token when the source cannot be created', async () => {
    const user = userEvent.setup({ delay: null });
    const { http, notifications, onDone } = renderFlyout();
    http.post.mockRejectedValueOnce(new Error('Bad request'));

    await fillForm(user, { name: 'Production Datadog' });
    await user.click(screen.getByTestId('externalSourceSubmitButton'));

    await waitFor(() =>
      expect(notifications.toasts.addError).toHaveBeenCalledWith(expect.any(Error), {
        title: 'Failed to create the external source',
      })
    );
    expect(http.post).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('externalSourceCredentials')).not.toBeInTheDocument();
    expect(screen.getByTestId('externalSourceNameInput')).toHaveValue('Production Datadog');
    expect(screen.getByTestId('externalSourceSubmitButton')).toBeEnabled();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('keeps the created source and lets the user retry when minting the token fails', async () => {
    const user = userEvent.setup({ delay: null });
    const { http, notifications } = renderFlyout();
    http.post
      .mockResolvedValueOnce(CREATED_SOURCE)
      .mockRejectedValueOnce(new Error('Rotation failed'))
      .mockResolvedValueOnce({ ingest_token: 'second-token' });

    await fillForm(user, { name: 'Production Datadog' });
    await user.click(screen.getByTestId('externalSourceSubmitButton'));

    expect(await screen.findByTestId('externalSourceTokenMissing')).toBeInTheDocument();
    expect(notifications.toasts.addError).toHaveBeenCalledWith(expect.any(Error), {
      title: 'Failed to generate the ingest token',
    });
    expect(notifications.toasts.addSuccess).toHaveBeenCalledWith(
      'Connected external source "Production Datadog"'
    );

    await user.click(screen.getByTestId('externalSourceGenerateToken'));

    expect(await screen.findByTestId('externalSourceIngestToken')).toHaveValue('second-token');
    expect(screen.queryByTestId('externalSourceTokenMissing')).not.toBeInTheDocument();
    expect(http.post).toHaveBeenCalledTimes(3);
    expect(http.post).toHaveBeenNthCalledWith(3, ROTATE_TOKEN_PATH);
  }, 30_000);

  it('closes without reporting a created source when cancelled', async () => {
    const user = userEvent.setup({ delay: null });
    const { onClose, onDone } = renderFlyout();

    await user.click(screen.getByTestId('externalSourceCancelButton'));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();
  });

  describe('closing with unsaved changes', () => {
    const getCloseModal = () => screen.queryByTestId('confirmExternalSourceCloseModal');

    it('closes right away when nothing changed', async () => {
      const user = userEvent.setup({ delay: null });
      const { onClose } = renderFlyout(EXISTING_SOURCE);

      await user.click(screen.getByTestId('externalSourceCancelButton'));

      expect(getCloseModal()).not.toBeInTheDocument();
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('asks before discarding an edit and keeps the changes when the user continues editing', async () => {
      const user = userEvent.setup({ delay: null });
      const { onClose } = renderFlyout(EXISTING_SOURCE);

      await user.type(screen.getByTestId('externalSourceNameInput'), ' EU');
      await user.click(screen.getByTestId('externalSourceCancelButton'));

      const modal = screen.getByTestId('confirmExternalSourceCloseModal');
      expect(modal).toHaveTextContent('Discard unsaved changes to source?');
      expect(onClose).not.toHaveBeenCalled();

      await user.click(within(modal).getByRole('button', { name: 'Continue editing' }));

      expect(getCloseModal()).not.toBeInTheDocument();
      expect(screen.getByTestId('externalSourceNameInput')).toHaveValue('Production Datadog EU');
      expect(onClose).not.toHaveBeenCalled();
    }, 30_000);

    it('closes once the user confirms discarding the changes', async () => {
      const user = userEvent.setup({ delay: null });
      const { http, onClose, onDone } = renderFlyout(EXISTING_SOURCE);

      await user.type(screen.getByTestId('externalSourceNameInput'), ' EU');
      await user.click(screen.getByTestId('externalSourceCancelButton'));
      await user.click(
        within(screen.getByTestId('confirmExternalSourceCloseModal')).getByRole('button', {
          name: 'Discard changes',
        })
      );

      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onDone).not.toHaveBeenCalled();
      expect(http.patch).not.toHaveBeenCalled();
    }, 30_000);

    it('asks before discarding a source that is not connected yet', async () => {
      const user = userEvent.setup({ delay: null });
      const { onClose } = renderFlyout();

      await user.type(screen.getByTestId('externalSourceNameInput'), 'Production Datadog');
      await user.click(screen.getByTestId('externalSourceCancelButton'));

      expect(getCloseModal()).toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();
    }, 30_000);
  });

  describe('editing an external source', () => {
    const getKindOption = (kind: string) =>
      within(screen.getByTestId(`externalSourceKindInput-${kind}`)).getByRole('radio');

    it('opens with the current values and the type and kind disabled', () => {
      renderFlyout(EXISTING_SOURCE);

      expect(screen.getByTestId('externalSourceFlyoutTitle')).toHaveTextContent('Edit source');
      expect(getSubmitButton()).toHaveTextContent('Save');
      const typeInput = getComboBoxSearchInput('externalSourceTypeInput');
      expect(typeInput).toHaveValue('Datadog');
      expect(typeInput).toBeDisabled();
      expect(getKindOption('alert')).toBeDisabled();
      expect(getKindOption('signal')).toBeDisabled();
      expect(screen.getByTestId('externalSourceNameInput')).toHaveValue('Production Datadog');
      expect(screen.getByTestId('externalSourceDescriptionInput')).toHaveValue('Owned by SRE');
      expect(screen.getByTestId('externalSourceTagsInput')).toHaveTextContent('prod');
      expect(screen.getByTestId('externalSourceRoutingTagsInput')).toHaveTextContent('sre');
    });

    it('does not load the source types, since the type cannot change', () => {
      renderFlyout(EXISTING_SOURCE);

      expect(mockUseFetchExternalSourceTypes).toHaveBeenLastCalledWith({ enabled: false });
    });

    it('shows the webhook URL of the source in the Credentials section, with a copy button', () => {
      renderFlyout(EXISTING_SOURCE);

      const credentials = screen.getByTestId('externalSourceCredentials');
      const webhookUrl = within(credentials).getByTestId('externalSourceWebhookUrl');
      expect(webhookUrl).toHaveAttribute('readonly');
      expect(webhookUrl).toHaveValue('/api/actions/events/.datadog/connector-1');
      expect(within(credentials).getByTestId('externalSourceWebhookUrlCopy')).toBeInTheDocument();
    });

    it('offers no ingest token, so a token in use is never rotated', () => {
      const { http } = renderFlyout(EXISTING_SOURCE);

      const credentials = screen.getByTestId('externalSourceCredentials');
      expect(
        within(credentials).queryByTestId('externalSourceIngestToken')
      ).not.toBeInTheDocument();
      expect(
        within(credentials).queryByTestId('externalSourceTokenMissing')
      ).not.toBeInTheDocument();
      expect(http.post).not.toHaveBeenCalled();
    });

    it('keeps Save disabled until a value changes', async () => {
      const user = userEvent.setup({ delay: null });
      renderFlyout(EXISTING_SOURCE);

      expect(getSubmitButton()).toBeDisabled();

      await user.type(screen.getByTestId('externalSourceNameInput'), ' EU');

      await waitFor(() => expect(getSubmitButton()).toBeEnabled());
    }, 30_000);

    it('patches the metadata, clearing what was emptied, and closes the flyout', async () => {
      const user = userEvent.setup({ delay: null });
      const { http, notifications, onClose, onDone } = renderFlyout(EXISTING_SOURCE);
      http.patch.mockResolvedValueOnce(UPDATED_SOURCE);

      const nameInput = screen.getByTestId('externalSourceNameInput');
      await user.clear(nameInput);
      await user.type(nameInput, 'Datadog EU');
      await user.clear(screen.getByTestId('externalSourceDescriptionInput'));
      await clearComboBox(user, 'externalSourceTagsInput');
      await addComboBoxValues(user, 'externalSourceRoutingTagsInput', ['oncall']);
      await blurField(user);
      await user.click(getSubmitButton());

      await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
      expect(onClose).not.toHaveBeenCalled();
      expect(http.post).not.toHaveBeenCalled();
      expect(http.patch).toHaveBeenCalledTimes(1);
      expect(http.patch).toHaveBeenCalledWith(
        `${ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_API_PATH}/source-1`,
        {
          body: JSON.stringify({
            metadata: {
              name: 'Datadog EU',
              description: null,
              tags: null,
              routing_tags: ['sre', 'oncall'],
            },
          }),
        }
      );
      expect(notifications.toasts.addSuccess).toHaveBeenCalledWith(
        'Updated external source "Datadog EU"'
      );
    }, 30_000);

    it('patches only the fields that changed', async () => {
      const user = userEvent.setup({ delay: null });
      const { http, onDone } = renderFlyout(EXISTING_SOURCE);
      http.patch.mockResolvedValueOnce(UPDATED_SOURCE);

      const nameInput = screen.getByTestId('externalSourceNameInput');
      await user.clear(nameInput);
      await user.type(nameInput, 'Datadog EU');
      await blurField(user);
      await user.click(getSubmitButton());

      await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
      expect(http.patch).toHaveBeenCalledWith(
        `${ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_API_PATH}/source-1`,
        { body: JSON.stringify({ metadata: { name: 'Datadog EU' } }) }
      );
    }, 30_000);

    it('closes without a request when the only edit is whitespace', async () => {
      const user = userEvent.setup({ delay: null });
      const { http, onDone } = renderFlyout(EXISTING_SOURCE);

      await user.type(screen.getByTestId('externalSourceNameInput'), '   ');
      await blurField(user);
      await user.click(getSubmitButton());

      await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
      expect(http.patch).not.toHaveBeenCalled();
    }, 30_000);

    it('stays on the form when the source cannot be updated', async () => {
      const user = userEvent.setup({ delay: null });
      const { http, notifications, onDone } = renderFlyout(EXISTING_SOURCE);
      http.patch.mockRejectedValueOnce(new Error('Not found'));

      await user.type(screen.getByTestId('externalSourceNameInput'), ' EU');
      await blurField(user);
      await user.click(getSubmitButton());

      await waitFor(() =>
        expect(notifications.toasts.addError).toHaveBeenCalledWith(expect.any(Error), {
          title: 'Failed to update the external source',
        })
      );
      expect(screen.getByTestId('externalSourceNameInput')).toHaveValue('Production Datadog EU');
      expect(getSubmitButton()).toBeEnabled();
      expect(onDone).not.toHaveBeenCalled();
    }, 30_000);
  });
});
