/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { copyToClipboard } from '@elastic/eui';
import {
  ContentListFooter,
  ContentListProvider,
  type ContentListFeatures,
} from '@kbn/content-list';
import { contentListQueryClient } from '@kbn/content-list-provider';
import type { HttpFetchOptionsWithPath } from '@kbn/core-http-browser';
import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import { notificationServiceMock } from '@kbn/core-notifications-browser-mocks';
import { EXTERNAL_SOURCE_TYPES } from '@kbn/alerting-v2-schemas';
import {
  ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_API_PATH,
  EXTERNAL_SOURCES_CONTENT_LIST_ID,
} from '../../constants';
import {
  toExternalSourceContentListItem,
  type ExternalSourceListItem,
} from '../../lib/external_sources/external_source_list_item';
import { ListPageTestProviders } from '../../test_utils/test_providers';
import { ExternalSourcesTable } from './external_sources_table';

const DELETE_PATH_PREFIX = `${ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_API_PATH}/`;
const toRequestPath = (request: string | HttpFetchOptionsWithPath): string =>
  typeof request === 'string' ? request : request.path;
const WRITE_CAPABILITIES = { alerting_v2_alerts: { read: true, all: true } };
const READ_ONLY_CAPABILITIES = { alerting_v2_alerts: { read: true, all: false } };

let mockHttp = httpServiceMock.createStartContract();
const mockNotifications = notificationServiceMock.createStartContract();
let mockCapabilities: Record<string, Record<string, boolean>> = WRITE_CAPABILITIES;
const mockFindItems = jest.fn();

jest.mock('@elastic/eui', () => ({
  ...jest.requireActual('@elastic/eui'),
  copyToClipboard: jest.fn(() => true),
}));

jest.mock('@kbn/core-di-browser', () => {
  const { UserCapabilities: ActualUserCapabilities } = jest.requireActual(
    '../../services/user_capabilities'
  );
  return {
    CoreStart: (key: string) => key,
    useService: (token: unknown) => {
      if (token === ActualUserCapabilities) {
        return new ActualUserCapabilities({ capabilities: mockCapabilities });
      }
      return token === 'http' ? mockHttp : mockNotifications;
    },
  };
});

jest.mock('../external_source_form/external_source_flyout', () => ({
  ExternalSourceFlyout: ({
    source,
    onClose,
  }: {
    source?: { name: string };
    onClose: () => void;
  }) => (
    <div data-test-subj="mockExternalSourceFlyout">
      {source?.name}
      <button type="button" data-test-subj="mockFlyoutClose" onClick={onClose}>
        close
      </button>
    </div>
  ),
}));

const FEATURES: ContentListFeatures = {
  sorting: {
    initialSort: { field: 'name', direction: 'asc' },
    fields: [{ field: 'name', name: 'Name' }],
  },
  search: true,
  selection: false,
};

const listItem = (
  overrides: Pick<ExternalSourceListItem, 'id' | 'name'> & Partial<ExternalSourceListItem>
): ExternalSourceListItem => ({
  type: 'datadog',
  kind: 'alert',
  tags: [],
  routingTags: [],
  connectorId: `connector-${overrides.id}`,
  ...overrides,
});

const items: ExternalSourceListItem[] = [
  listItem({ id: 'source-1', name: 'Production Datadog', connectorId: 'connector-1' }),
  listItem({ id: 'source-2', name: 'Staging', connectorId: 'connector-2' }),
];

const renderTable = async (tableItems: ExternalSourceListItem[] = items) => {
  mockFindItems.mockResolvedValue({
    items: tableItems.map(toExternalSourceContentListItem),
    total: tableItems.length,
  });
  render(
    <ListPageTestProviders>
      <ContentListProvider
        id="externalSourcesTableTest"
        labels={{ entity: 'external source', entityPlural: 'external sources' }}
        dataSource={{ findItems: mockFindItems, debounceMs: 0 }}
        features={FEATURES}
      >
        <ExternalSourcesTable />
      </ContentListProvider>
    </ListPageTestProviders>
  );
  await screen.findByText(tableItems[0].name);
};

const openActionsMenu = async (sourceId: string) => {
  await userEvent.click(screen.getByTestId(`externalSourceActionsButton-${sourceId}`));
};

describe('ExternalSourcesTable', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    contentListQueryClient.clear();
    mockCapabilities = WRITE_CAPABILITIES;
    mockHttp = httpServiceMock.createStartContract();
    mockHttp.delete.mockResolvedValue(undefined);
  });

  it('shows the type under the name of each external source', async () => {
    await renderTable();

    const typeLabel = screen.getByTestId('externalSourceType-source-1');
    expect(typeLabel).toHaveTextContent('Datadog');
    expect(screen.getByText('Production Datadog').closest('td')).toContainElement(typeLabel);
    expect(screen.queryByRole('columnheader', { name: 'Type' })).not.toBeInTheDocument();
  });

  it.each(EXTERNAL_SOURCE_TYPES)('shows a label for the %s type', async (type) => {
    await renderTable([listItem({ id: 'source', name: 'Source', type })]);

    expect(screen.getByTestId('externalSourceType-source').textContent?.trim()).toBeTruthy();
  });

  it('shows the kind of each external source', async () => {
    await renderTable([
      listItem({ id: 'source-1', name: 'Production Datadog', kind: 'alert' }),
      listItem({ id: 'source-2', name: 'Datadog events', kind: 'signal' }),
    ]);

    expect(screen.getByRole('columnheader', { name: 'Kind' })).toBeInTheDocument();
    expect(screen.getAllByTestId('kindBadge').map(({ textContent }) => textContent)).toEqual([
      'Alerts',
      'Events',
    ]);
  });

  it('offers one three-dot actions button per external source', async () => {
    await renderTable();

    expect(screen.getAllByRole('button', { name: 'More actions' })).toHaveLength(2);
    expect(screen.getByTestId('externalSourceActionsButton-source-1')).toBeInTheDocument();
    expect(screen.getByTestId('externalSourceActionsButton-source-2')).toBeInTheDocument();
  });

  it('offers editing, copying the webhook URL and deleting to a user who can write alerts', async () => {
    await renderTable();

    await openActionsMenu('source-1');

    expect(screen.getByTestId('externalSourceEditAction-source-1')).toHaveTextContent('Edit');
    expect(screen.getByTestId('externalSourceCopyWebhookUrlAction-source-1')).toHaveTextContent(
      'Copy webhook URL'
    );
    expect(screen.getByTestId('externalSourceDeleteAction-source-1')).toHaveTextContent('Delete');
  });

  it('offers only copying the webhook URL to a user who cannot write alerts', async () => {
    mockCapabilities = READ_ONLY_CAPABILITIES;
    await renderTable();

    await openActionsMenu('source-1');

    expect(screen.getByTestId('externalSourceCopyWebhookUrlAction-source-1')).toBeInTheDocument();
    expect(screen.queryByTestId('externalSourceEditAction-source-1')).not.toBeInTheDocument();
    expect(screen.queryByTestId('externalSourceDeleteAction-source-1')).not.toBeInTheDocument();
  });

  it('opens the edit flyout for the chosen external source and closes it', async () => {
    await renderTable();

    expect(screen.queryByTestId('mockExternalSourceFlyout')).not.toBeInTheDocument();

    await openActionsMenu('source-2');
    await userEvent.click(screen.getByTestId('externalSourceEditAction-source-2'));

    expect(screen.getByTestId('mockExternalSourceFlyout')).toHaveTextContent('Staging');

    await userEvent.click(screen.getByTestId('mockFlyoutClose'));

    expect(screen.queryByTestId('mockExternalSourceFlyout')).not.toBeInTheDocument();
  });

  describe('copying the webhook URL', () => {
    const copyWebhookUrl = async (sourceId: string) => {
      await openActionsMenu(sourceId);
      await userEvent.click(screen.getByTestId(`externalSourceCopyWebhookUrlAction-${sourceId}`));
    };

    it('copies the URL on the public base URL and confirms it', async () => {
      mockHttp = httpServiceMock.createStartContract({
        publicBaseUrl: 'https://kibana.example.com',
      });
      await renderTable();

      await copyWebhookUrl('source-2');

      expect(copyToClipboard).toHaveBeenCalledWith(
        'https://kibana.example.com/api/actions/events/.datadog/connector-2'
      );
      expect(mockNotifications.toasts.addSuccess).toHaveBeenCalledWith('Webhook URL copied');
    });

    it('copies a path relative to the Kibana host, with the server base path, without a public base URL', async () => {
      mockHttp = httpServiceMock.createStartContract({ basePath: '/abc' });
      await renderTable();

      await copyWebhookUrl('source-1');

      expect(copyToClipboard).toHaveBeenCalledWith('/abc/api/actions/events/.datadog/connector-1');
    });

    it('reports a failed copy', async () => {
      jest.mocked(copyToClipboard).mockReturnValueOnce(false);
      await renderTable();

      await copyWebhookUrl('source-1');

      expect(mockNotifications.toasts.addDanger).toHaveBeenCalledWith(
        'Failed to copy the webhook URL'
      );
      expect(mockNotifications.toasts.addSuccess).not.toHaveBeenCalled();
    });
  });

  it('deletes the external source after the user confirms', async () => {
    await renderTable();

    await openActionsMenu('source-1');
    await userEvent.click(screen.getByTestId('externalSourceDeleteAction-source-1'));

    const modal = screen.getByTestId('deleteExternalSourceConfirmModal');
    expect(within(modal).getByText('Production Datadog')).toBeInTheDocument();
    expect(mockHttp.delete).not.toHaveBeenCalled();

    await userEvent.click(within(modal).getByRole('button', { name: 'Delete' }));

    await waitFor(() => {
      expect(mockHttp.delete).toHaveBeenCalledWith(
        `${ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_API_PATH}/source-1`
      );
    });
    await waitFor(() => {
      expect(screen.queryByTestId('deleteExternalSourceConfirmModal')).not.toBeInTheDocument();
    });
  });

  it('does not delete the external source when the user cancels', async () => {
    await renderTable();

    await openActionsMenu('source-1');
    await userEvent.click(screen.getByTestId('externalSourceDeleteAction-source-1'));
    await userEvent.click(
      within(screen.getByTestId('deleteExternalSourceConfirmModal')).getByRole('button', {
        name: 'Cancel',
      })
    );

    expect(screen.queryByTestId('deleteExternalSourceConfirmModal')).not.toBeInTheDocument();
    expect(mockHttp.delete).not.toHaveBeenCalled();
  });

  it('moves back a page after deleting the only external source on the last page', async () => {
    let storedSources = [...items];
    mockFindItems.mockImplementation(async ({ page }) => ({
      items: storedSources
        .slice(page.index * page.size, (page.index + 1) * page.size)
        .map(toExternalSourceContentListItem),
      total: storedSources.length,
    }));
    mockHttp.delete.mockImplementation(async (path) => {
      storedSources = storedSources.filter(
        ({ id }) => toRequestPath(path) !== `${DELETE_PATH_PREFIX}${id}`
      );
      return undefined;
    });
    render(
      <ListPageTestProviders>
        <ContentListProvider
          id={EXTERNAL_SOURCES_CONTENT_LIST_ID}
          queryKeyScope={EXTERNAL_SOURCES_CONTENT_LIST_ID}
          labels={{ entity: 'external source', entityPlural: 'external sources' }}
          dataSource={{ findItems: mockFindItems, debounceMs: 0 }}
          features={{ ...FEATURES, pagination: { initialPageSize: 1 } }}
        >
          <ExternalSourcesTable />
          <ContentListFooter />
        </ContentListProvider>
      </ListPageTestProviders>
    );
    await screen.findByText('Production Datadog');

    await userEvent.click(screen.getByTestId('pagination-button-next'));
    await screen.findByText('Staging');

    await openActionsMenu('source-2');
    await userEvent.click(screen.getByTestId('externalSourceDeleteAction-source-2'));
    await userEvent.click(
      within(screen.getByTestId('deleteExternalSourceConfirmModal')).getByRole('button', {
        name: 'Delete',
      })
    );

    expect(await screen.findByText('Production Datadog')).toBeInTheDocument();
    expect(screen.queryByText('Staging')).not.toBeInTheDocument();
  });
});
