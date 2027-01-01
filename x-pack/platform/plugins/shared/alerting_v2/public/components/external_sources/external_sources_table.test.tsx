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
import { I18nProvider } from '@kbn/i18n-react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import { notificationServiceMock } from '@kbn/core-notifications-browser-mocks';
import { EXTERNAL_SOURCE_TYPES } from '@kbn/alerting-v2-schemas';
import type { ExternalSourceType } from '@kbn/alerting-v2-schemas';
import { ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_API_PATH } from '../../constants';
import type { ExternalSourceListItem } from '../../hooks/use_fetch_external_sources';
import {
  filterExternalSources,
  filterExternalSourcesByName,
  filterExternalSourcesByType,
  ExternalSourcesTable,
} from './external_sources_table';

const WRITE_CAPABILITIES = { alerting_v2_alerts: { read: true, all: true } };
const READ_ONLY_CAPABILITIES = { alerting_v2_alerts: { read: true, all: false } };

let mockHttp = httpServiceMock.createStartContract();
const mockNotifications = notificationServiceMock.createStartContract();
let mockCapabilities: Record<string, Record<string, boolean>> = WRITE_CAPABILITIES;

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

// Datadog is the only external source type so far: a second one stands in to prove the others are filtered out.
const OTHER_TYPE = 'other-source-type' as ExternalSourceType;
const otherTypeItem = listItem({
  id: 'source-3',
  name: 'Production Other',
  type: OTHER_TYPE,
  connectorId: 'connector-3',
});
const mixedItems: ExternalSourceListItem[] = [...items, otherTypeItem];

const TYPE_FILTER_BUTTON = 'externalSourcesTypeFilter-button';
const typeFilterOption = (type: string) => `externalSourcesTypeFilter-popover-option-${type}`;

// EUI keeps `pointer-events: none` on a popover panel while it opens, which jsdom never lifts.
const popoverUser = userEvent.setup({ pointerEventsCheck: 0 });

const openTypeFilter = async () => {
  await popoverUser.click(screen.getByTestId(TYPE_FILTER_BUTTON));
};

const toggleTypeFilterOption = async (type: string) => {
  await popoverUser.click(screen.getByTestId(typeFilterOption(type)));
};

const renderTable = (tableItems: ExternalSourceListItem[] = items) =>
  render(
    <I18nProvider>
      <QueryClientProvider client={new QueryClient()}>
        <ExternalSourcesTable isLoading={false} items={tableItems} />
      </QueryClientProvider>
    </I18nProvider>
  );

const openActionsMenu = async (sourceId: string) => {
  await userEvent.click(screen.getByTestId(`externalSourceActionsButton-${sourceId}`));
};

describe('ExternalSourcesTable', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCapabilities = WRITE_CAPABILITIES;
    mockHttp = httpServiceMock.createStartContract();
    mockHttp.delete.mockResolvedValue(undefined);
  });

  it('shows the type under the name of each external source', () => {
    renderTable();

    const nameCell = screen.getByText('Production Datadog').closest('td');
    expect(nameCell).not.toBeNull();
    expect(
      within(nameCell as HTMLElement).getByTestId('externalSourceType-source-1')
    ).toHaveTextContent('Datadog');
    expect(screen.queryByRole('columnheader', { name: 'Type' })).not.toBeInTheDocument();
  });

  it.each(EXTERNAL_SOURCE_TYPES)('shows a label for the %s type', (type) => {
    renderTable([listItem({ id: 'source', name: 'Source', type })]);

    expect(screen.getByTestId('externalSourceType-source').textContent?.trim()).toBeTruthy();
  });

  describe('filtering by type', () => {
    it('offers one option per external source type, with its label', async () => {
      renderTable();

      await openTypeFilter();

      EXTERNAL_SOURCE_TYPES.forEach((type) => {
        expect(screen.getByTestId(typeFilterOption(type))).toHaveTextContent('Datadog');
      });
      expect(screen.getAllByRole('option')).toHaveLength(EXTERNAL_SOURCE_TYPES.length);
    });

    it('lists every source while no type is selected', () => {
      renderTable(mixedItems);

      expect(screen.getByText('Production Datadog')).toBeInTheDocument();
      expect(screen.getByText('Staging')).toBeInTheDocument();
      expect(screen.getByText('Production Other')).toBeInTheDocument();
    });

    it('shows only the sources of the selected type, and every source again once it is cleared', async () => {
      renderTable(mixedItems);

      await openTypeFilter();
      await toggleTypeFilterOption('datadog');

      expect(screen.getByText('Production Datadog')).toBeInTheDocument();
      expect(screen.getByText('Staging')).toBeInTheDocument();
      expect(screen.queryByText('Production Other')).not.toBeInTheDocument();

      await toggleTypeFilterOption('datadog');

      expect(screen.getByText('Production Datadog')).toBeInTheDocument();
      expect(screen.getByText('Staging')).toBeInTheDocument();
      expect(screen.getByText('Production Other')).toBeInTheDocument();
    });

    it('shows the number of selected types on the filter button', async () => {
      renderTable();

      await openTypeFilter();
      await toggleTypeFilterOption('datadog');

      expect(
        screen.getByTestId(TYPE_FILTER_BUTTON).querySelector('.euiNotificationBadge')
      ).toHaveTextContent('1');
    });

    it('combines with the name search', async () => {
      renderTable(mixedItems);

      await openTypeFilter();
      await toggleTypeFilterOption('datadog');
      await userEvent.type(screen.getByTestId('externalSourcesListSearch'), 'production');

      expect(screen.getByText('Production Datadog')).toBeInTheDocument();
      expect(screen.queryByText('Staging')).not.toBeInTheDocument();
      expect(screen.queryByText('Production Other')).not.toBeInTheDocument();
    });

    it('shows the no-matches message when no source matches the search and the type', async () => {
      renderTable([otherTypeItem]);

      expect(screen.getByText('Production Other')).toBeInTheDocument();

      await openTypeFilter();
      await toggleTypeFilterOption('datadog');

      expect(screen.queryByText('Production Other')).not.toBeInTheDocument();
      expect(screen.getByText('No external sources match your search.')).toBeInTheDocument();
    });

    it('shows the no-sources message, not the no-matches one, when there is nothing to filter', () => {
      renderTable([]);

      expect(
        screen.getByText(
          'No external sources yet. Add an external source to start receiving alerts.'
        )
      ).toBeInTheDocument();
      expect(screen.queryByText('No external sources match your search.')).not.toBeInTheDocument();
    });
  });

  it('offers one three-dot actions button per external source', () => {
    renderTable();

    expect(screen.getAllByRole('button', { name: 'More actions' })).toHaveLength(2);
    expect(screen.getByTestId('externalSourceActionsButton-source-1')).toBeInTheDocument();
    expect(screen.getByTestId('externalSourceActionsButton-source-2')).toBeInTheDocument();
  });

  it('offers editing, copying the webhook URL and deleting to a user who can write alerts', async () => {
    renderTable();

    await openActionsMenu('source-1');

    expect(screen.getByTestId('externalSourceEditAction-source-1')).toHaveTextContent('Edit');
    expect(screen.getByTestId('externalSourceCopyWebhookUrlAction-source-1')).toHaveTextContent(
      'Copy webhook URL'
    );
    expect(screen.getByTestId('externalSourceDeleteAction-source-1')).toHaveTextContent('Delete');
  });

  it('offers only copying the webhook URL to a user who cannot write alerts', async () => {
    mockCapabilities = READ_ONLY_CAPABILITIES;
    renderTable();

    await openActionsMenu('source-1');

    expect(screen.getByTestId('externalSourceCopyWebhookUrlAction-source-1')).toBeInTheDocument();
    expect(screen.queryByTestId('externalSourceEditAction-source-1')).not.toBeInTheDocument();
    expect(screen.queryByTestId('externalSourceDeleteAction-source-1')).not.toBeInTheDocument();
  });

  it('opens the edit flyout for the chosen external source and closes it', async () => {
    renderTable();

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
      renderTable();

      await copyWebhookUrl('source-2');

      expect(copyToClipboard).toHaveBeenCalledWith(
        'https://kibana.example.com/api/actions/events/.datadog/connector-2'
      );
      expect(mockNotifications.toasts.addSuccess).toHaveBeenCalledWith('Webhook URL copied');
    });

    it('copies a path relative to the Kibana host, with the server base path, without a public base URL', async () => {
      mockHttp = httpServiceMock.createStartContract({ basePath: '/abc' });
      renderTable();

      await copyWebhookUrl('source-1');

      expect(copyToClipboard).toHaveBeenCalledWith('/abc/api/actions/events/.datadog/connector-1');
    });

    it('reports a failed copy', async () => {
      jest.mocked(copyToClipboard).mockReturnValueOnce(false);
      renderTable();

      await copyWebhookUrl('source-1');

      expect(mockNotifications.toasts.addDanger).toHaveBeenCalledWith(
        'Failed to copy the webhook URL'
      );
      expect(mockNotifications.toasts.addSuccess).not.toHaveBeenCalled();
    });
  });

  it('deletes the external source after the user confirms', async () => {
    renderTable();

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
    renderTable();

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
});

describe('filterExternalSourcesByName', () => {
  it('returns every external source for a blank search', () => {
    expect(filterExternalSourcesByName(items, '  ')).toEqual(items);
  });

  it('matches the name case-insensitively', () => {
    expect(filterExternalSourcesByName(items, 'PROD')).toEqual([items[0]]);
  });

  it('does not match on the type', () => {
    expect(filterExternalSourcesByName(items, 'datadog')).toEqual([items[0]]);
  });
});

describe('filterExternalSourcesByType', () => {
  it('returns every external source when no type is given', () => {
    expect(filterExternalSourcesByType(mixedItems, [])).toEqual(mixedItems);
  });

  it('keeps only the sources of the given type', () => {
    expect(filterExternalSourcesByType(mixedItems, ['datadog'])).toEqual(items);
    expect(filterExternalSourcesByType(mixedItems, [OTHER_TYPE])).toEqual([otherTypeItem]);
  });

  it('keeps the sources of any of several given types', () => {
    expect(filterExternalSourcesByType(mixedItems, ['datadog', OTHER_TYPE])).toEqual(mixedItems);
  });

  it('returns nothing when no source has the given type', () => {
    expect(filterExternalSourcesByType(items, [OTHER_TYPE])).toEqual([]);
  });
});

describe('filterExternalSources', () => {
  it('returns every external source for a blank search and no type', () => {
    expect(filterExternalSources(mixedItems, { searchText: ' ', types: [] })).toEqual(mixedItems);
  });

  it('filters by the search text alone', () => {
    expect(filterExternalSources(mixedItems, { searchText: 'prod', types: [] })).toEqual([
      items[0],
      otherTypeItem,
    ]);
  });

  it('filters by the type alone', () => {
    expect(filterExternalSources(mixedItems, { searchText: '', types: ['datadog'] })).toEqual(
      items
    );
  });

  it('keeps only the sources that match both the search text and the type', () => {
    expect(filterExternalSources(mixedItems, { searchText: 'prod', types: ['datadog'] })).toEqual([
      items[0],
    ]);
    expect(filterExternalSources(mixedItems, { searchText: 'stag', types: [OTHER_TYPE] })).toEqual(
      []
    );
  });
});
