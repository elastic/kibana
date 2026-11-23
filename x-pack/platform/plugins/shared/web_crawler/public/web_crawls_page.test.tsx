/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { QueryClientProvider } from '@kbn/react-query';
import { applicationServiceMock } from '@kbn/core-application-browser-mocks';
import { chromeServiceMock } from '@kbn/core-chrome-browser-mocks';
import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import { sharePluginMock } from '@kbn/share-plugin/public/mocks';
import { INDEX_MANAGEMENT_LOCATOR_ID } from '@kbn/index-management-shared-types';
import { WEB_CRAWLS_PATH, WEB_CRAWL_INFERENCE_ENDPOINTS_PATH } from '../common/constants';
import type { WebCrawl, WebCrawlInferenceEndpoint } from '../common/types';
import { buildWebCrawlWorkflowYaml } from '../common/web_crawl_schedule';
import {
  createHttpError,
  createTestQueryClient,
  createWebCrawl,
  renderWithWebCrawlerContext,
} from './test_utils';
import { WebCrawlsPage } from './web_crawls_page';

const WORKFLOWS_PATH = '/api/workflows';
const WORKFLOW_PATH = '/api/workflows/workflow';
const API_VERSION = '2023-10-31';

const STOP = 'webCrawlsStop';
const CRAWL_AGAIN = 'webCrawlsCrawlAgain';
const SCHEDULE = 'webCrawlsSchedule';
const DELETE = 'webCrawlsDelete';
const ERROR_CALLOUT = 'webCrawlsError';
const SCHEDULE_MODAL = 'webCrawlScheduleModal';
const NEW_SCHEDULE = 'webCrawlsNewSchedule';
const RUNNING_COUNT = 'webCrawlsRunningCount';

interface WorkflowSummary {
  id: string;
  name: string;
  enabled: boolean;
}

interface RenderOptions {
  canReadWorkflows?: boolean;
  canCreateWorkflows?: boolean;
  hasWorkflowsApp?: boolean;
}

const runningCrawl = createWebCrawl({
  id: 'running-1',
  url: 'https://running.example',
  indexName: 'web-crawl-running-example',
  startedAt: '2026-01-02T00:00:00.000Z',
});
const completedCrawl = createWebCrawl({
  id: 'completed-1',
  url: 'https://completed.example/docs',
  indexName: 'web-crawl-completed-example',
  status: 'completed',
  maxDepth: 4,
  maxDocuments: 120,
  documentsCount: 37,
  startedAt: '2026-01-01T00:00:00.000Z',
  finishedAt: '2026-01-01T00:02:05.000Z',
});

describe('WebCrawlsPage', () => {
  let http: ReturnType<typeof httpServiceMock.createStartContract>;
  let application: ReturnType<typeof applicationServiceMock.createStartContract>;
  let crawls: WebCrawl[];
  let workflows: WorkflowSummary[];
  let endpoints: WebCrawlInferenceEndpoint[];
  const indexManagementLocator = sharePluginMock.createLocator();
  const share = sharePluginMock.createStartContract();
  const getLocator = jest.spyOn(share.url.locators, 'get');

  const renderPage = async ({
    canReadWorkflows = true,
    canCreateWorkflows = true,
    hasWorkflowsApp = true,
  }: RenderOptions = {}) => {
    application.capabilities = {
      ...application.capabilities,
      workflowsManagement: { readWorkflow: canReadWorkflows, createWorkflow: canCreateWorkflows },
    };
    const chrome = chromeServiceMock.createStartContract();
    chrome.navLinks.has.mockImplementation((id: string) => hasWorkflowsApp && id === 'workflows');

    renderWithWebCrawlerContext(
      <QueryClientProvider client={createTestQueryClient()}>
        <WebCrawlsPage />
      </QueryClientProvider>,
      { services: { http, share, application, chrome } }
    );

    await waitFor(() => expect(http.get).toHaveBeenCalledWith(WEB_CRAWLS_PATH));
    await waitFor(() =>
      expect(screen.getByTestId('webCrawlsTable')).not.toHaveClass('euiBasicTable-loading')
    );
  };

  const findRow = async (url: string) => {
    const link = await screen.findByRole('link', {
      name: new RegExp(url.replace(/[./]/g, '\\$&')),
    });
    const row = link.closest('tr');
    if (!row) {
      throw new Error(`No table row for ${url}`);
    }
    return row;
  };

  // A row with more than two actions collapses them into a menu.
  const findRowAction = async (url: string, action: string) => {
    const row = await findRow(url);
    const toggle = within(row).queryByTestId('euiCollapsedItemActionsButton');
    if (!toggle) {
      return within(row).getByTestId(action);
    }
    fireEvent.click(toggle);
    return waitFor(() => {
      const menuItem = screen.getAllByTestId(action).find((element) => !element.closest('tr'));
      if (!menuItem) {
        throw new Error(`No ${action} in the actions menu of ${url}`);
      }
      return menuItem;
    });
  };

  const getWorkflowsRequests = () =>
    http.get.mock.calls.filter(([path]) => String(path) === WORKFLOWS_PATH);

  beforeEach(() => {
    jest.clearAllMocks();
    crawls = [runningCrawl, completedCrawl];
    workflows = [];
    endpoints = [{ inferenceId: '.jina-reader', service: 'elastic' }];
    http = httpServiceMock.createStartContract();
    http.get.mockImplementation(async (path) => {
      switch (String(path)) {
        case WEB_CRAWLS_PATH:
          return { crawls };
        case WORKFLOWS_PATH:
          return { results: workflows };
        case WEB_CRAWL_INFERENCE_ENDPOINTS_PATH:
          return { endpoints };
        default:
          throw new Error(`Unexpected GET ${String(path)}`);
      }
    });
    application = applicationServiceMock.createStartContract();
    application.getUrlForApp.mockImplementation(
      (appId, options) => `/app/${appId}${options?.path ?? ''}`
    );
    indexManagementLocator.getRedirectUrl.mockImplementation(
      ({ indexName }: { indexName?: string }) => `/app/indices/${indexName}`
    );
    getLocator.mockImplementation((id) =>
      id === INDEX_MANAGEMENT_LOCATOR_ID ? indexManagementLocator : undefined
    );
  });

  it('renders the title, the crawl form, the crawls and how many are running', async () => {
    await renderPage();

    expect(
      within(screen.getByTestId('webCrawlsPage')).getByRole('heading', {
        level: 1,
        name: 'Web crawls',
      })
    ).toBeInTheDocument();
    expect(screen.getByTestId('webCrawlUrl')).toBeEnabled();
    expect(await findRow(runningCrawl.url)).toHaveTextContent('Running');
    expect(await findRow(completedCrawl.url)).toHaveTextContent('Completed');
    expect(screen.getByTestId(RUNNING_COUNT)).toHaveTextContent('1 running');
  });

  it('tells the user how to start when there are no crawls', async () => {
    crawls = [];
    await renderPage();

    expect(
      await screen.findByText('No crawls yet. Enter a URL above to start one.')
    ).toBeInTheDocument();
    expect(screen.queryByTestId(RUNNING_COUNT)).not.toBeInTheDocument();
    expect(screen.queryByTestId(ERROR_CALLOUT)).not.toBeInTheDocument();
  });

  it('links each index to its details', async () => {
    await renderPage();

    expect(
      await screen.findByRole('link', { name: 'web-crawl-completed-example' })
    ).toHaveAttribute('href', '/app/indices/web-crawl-completed-example');
    expect(indexManagementLocator.getRedirectUrl).toHaveBeenCalledWith({
      page: 'index_details',
      indexName: 'web-crawl-completed-example',
    });
  });

  it('shows index names without links when index management is unavailable', async () => {
    getLocator.mockReturnValue(undefined);
    await renderPage();

    expect(await screen.findByText('web-crawl-completed-example')).toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'web-crawl-completed-example' })
    ).not.toBeInTheDocument();
  });

  it("shows the server's message when the crawls cannot be loaded", async () => {
    http.get.mockRejectedValue(createHttpError('Crawl history is unavailable', 500));
    await renderPage({ canReadWorkflows: false });

    expect(await screen.findByTestId(ERROR_CALLOUT)).toHaveTextContent(
      'Crawl history is unavailable'
    );
    expect(screen.getByTestId('webCrawlUrl')).toBeEnabled();
  });

  describe('starting a crawl', () => {
    const submitUrl = (url: string) => {
      fireEvent.change(screen.getByTestId('webCrawlUrl'), { target: { value: url } });
      fireEvent.click(screen.getByTestId('webCrawlSubmit'));
    };

    it('explains that crawls cannot start, and keeps the form from starting one, while there is no inference endpoint', async () => {
      endpoints = [];
      await renderPage();

      expect(await screen.findByTestId('webCrawlNoEndpoint')).toHaveTextContent(
        'Connect the Elastic Inference Service or add a document_extraction endpoint'
      );
      expect(screen.getByTestId('webCrawlSubmit')).toBeDisabled();
    });

    it('shows no warning when there is an inference endpoint, or when they cannot be listed', async () => {
      await renderPage();
      await waitFor(() =>
        expect(http.get).toHaveBeenCalledWith(WEB_CRAWL_INFERENCE_ENDPOINTS_PATH)
      );

      expect(screen.queryByTestId('webCrawlNoEndpoint')).not.toBeInTheDocument();
      expect(screen.getByTestId('webCrawlSubmit')).toBeEnabled();
    });

    it('starts the crawl from the form and lists it', async () => {
      await renderPage();
      const startedCrawl = createWebCrawl({ id: 'running-2', url: 'https://new.example' });
      http.post.mockImplementation(async () => {
        crawls = [startedCrawl, ...crawls];
        return startedCrawl;
      });

      submitUrl('https://new.example');

      expect(await findRow('https://new.example')).toHaveTextContent('Running');
      expect(http.post).toHaveBeenCalledTimes(1);
      expect(http.post).toHaveBeenCalledWith(WEB_CRAWLS_PATH, {
        body: JSON.stringify({
          url: 'https://new.example',
          maxDepth: 2,
          maxDocuments: 500,
          includePaths: [],
          excludePaths: [],
          indexName: 'web-crawl-new.example',
          seedUrls: [],
          sitemapUrls: [],
          fileExtensions: [],
        }),
      });
      expect(await screen.findByTestId(RUNNING_COUNT)).toHaveTextContent('2 running');
    });

    it("shows the server's refusal in the form, not as a page error", async () => {
      await renderPage();
      http.post.mockRejectedValue(createHttpError('running.example is already being crawled', 409));

      submitUrl('https://running.example');

      expect(
        await screen.findByText('running.example is already being crawled')
      ).toBeInTheDocument();
      expect(screen.queryByTestId(ERROR_CALLOUT)).not.toBeInTheDocument();
    });

    it("crawls a site again with the earlier crawl's values, not the ones in the form", async () => {
      const earlierCrawl = {
        ...completedCrawl,
        includePaths: ['/docs', '/blog'],
        excludePaths: ['/docs/archive'],
        indexName: 'docs',
        seedUrls: ['https://completed.example/blog', 'https://docs.completed.example/x,y'],
        sitemapUrls: ['https://completed.example/sitemap-docs.xml'],
        fileExtensions: [],
      };
      crawls = [runningCrawl, earlierCrawl];
      await renderPage({ canCreateWorkflows: false });
      http.post.mockResolvedValue({ ...earlierCrawl, id: 'running-3', status: 'running' });
      fireEvent.change(screen.getByTestId('webCrawlIncludePaths'), {
        target: { value: 'not-a-path' },
      });
      fireEvent.change(screen.getByTestId('webCrawlIndexName'), {
        target: { value: 'Not An Index' },
      });

      fireEvent.click(await findRowAction(completedCrawl.url, CRAWL_AGAIN));

      await waitFor(() => expect(http.post).toHaveBeenCalledTimes(1));
      expect(http.post).toHaveBeenCalledWith(WEB_CRAWLS_PATH, {
        body: JSON.stringify({
          url: 'https://completed.example/docs',
          maxDepth: 4,
          maxDocuments: 120,
          includePaths: ['/docs', '/blog'],
          excludePaths: ['/docs/archive'],
          indexName: 'docs',
          seedUrls: ['https://completed.example/blog', 'https://docs.completed.example/x,y'],
          sitemapUrls: ['https://completed.example/sitemap-docs.xml'],
          fileExtensions: [],
        }),
      });
    });
  });

  describe('stopping and deleting a crawl', () => {
    it('asks the server to stop the crawl and shows it as stopping', async () => {
      await renderPage({ canCreateWorkflows: false });
      const stoppingCrawl = { ...runningCrawl, isStopping: true };
      http.post.mockImplementation(async () => {
        crawls = [stoppingCrawl, completedCrawl];
        return stoppingCrawl;
      });

      fireEvent.click(await findRowAction(runningCrawl.url, STOP));

      await waitFor(async () =>
        expect(await findRow(runningCrawl.url)).toHaveTextContent('Stopping')
      );
      expect(http.post).toHaveBeenCalledWith(`${WEB_CRAWLS_PATH}/running-1/_cancel`);
      expect(screen.queryByTestId(ERROR_CALLOUT)).not.toBeInTheDocument();
    });

    it('deletes the crawl and removes it from the list', async () => {
      await renderPage({ canCreateWorkflows: false });
      http.delete.mockImplementation(async () => {
        crawls = [runningCrawl];
      });

      fireEvent.click(await findRowAction(completedCrawl.url, DELETE));

      await waitFor(() =>
        expect(screen.queryByRole('link', { name: /completed\.example/ })).not.toBeInTheDocument()
      );
      expect(http.delete).toHaveBeenCalledWith(`${WEB_CRAWLS_PATH}/completed-1`);
      expect(screen.queryByTestId(ERROR_CALLOUT)).not.toBeInTheDocument();
    });

    it("shows the server's message of the latest failed action, until one succeeds", async () => {
      await renderPage({ canCreateWorkflows: false });
      http.post.mockRejectedValue(createHttpError('Stop failed'));
      http.delete.mockRejectedValueOnce(createHttpError('Delete failed'));
      http.delete.mockResolvedValue(undefined);

      fireEvent.click(await findRowAction(runningCrawl.url, STOP));
      expect(await screen.findByTestId(ERROR_CALLOUT)).toHaveTextContent('Stop failed');

      fireEvent.click(await findRowAction(completedCrawl.url, DELETE));
      await waitFor(() =>
        expect(screen.getByTestId(ERROR_CALLOUT)).toHaveTextContent('Delete failed')
      );

      fireEvent.click(await findRowAction(completedCrawl.url, DELETE));
      await waitFor(() => expect(screen.queryByTestId(ERROR_CALLOUT)).not.toBeInTheDocument());
    });
  });

  describe('scheduling a crawl', () => {
    const openScheduleModal = async () => {
      fireEvent.click(await findRowAction(completedCrawl.url, SCHEDULE));
      return screen.findByTestId(SCHEDULE_MODAL);
    };

    const confirmEveryTwoHours = () => {
      fireEvent.change(screen.getByTestId('webCrawlScheduleEvery'), { target: { value: '2' } });
      fireEvent.change(screen.getByTestId('webCrawlScheduleUnit'), { target: { value: 'h' } });
      fireEvent.click(screen.getByTestId('confirmModalConfirmButton'));
    };

    it.each<[string, RenderOptions, number]>([
      ['cannot create workflows', { canCreateWorkflows: false }, 1],
      ['cannot read workflows', { canReadWorkflows: false }, 0],
      ['has no Workflows app', { hasWorkflowsApp: false }, 0],
    ])(
      'is not offered, and schedules are listed only if readable, when the user %s',
      async (_, options, listedSections) => {
        workflows = [{ id: 'workflow-1', name: 'Web crawl: example', enabled: true }];
        await renderPage(options);

        const completedRow = await findRow(completedCrawl.url);

        expect(within(completedRow).queryByTestId(SCHEDULE)).not.toBeInTheDocument();
        expect(
          within(completedRow).queryByTestId('euiCollapsedItemActionsButton')
        ).not.toBeInTheDocument();
        expect(within(await findRow(runningCrawl.url)).queryByTestId(SCHEDULE)).toBeNull();
        expect(screen.queryByTestId(NEW_SCHEDULE)).not.toBeInTheDocument();
        await waitFor(() => expect(getWorkflowsRequests()).toHaveLength(listedSections));
        await waitFor(() =>
          expect(screen.queryAllByTestId('webCrawlsSchedules')).toHaveLength(listedSections)
        );
        expect(screen.queryAllByRole('heading', { name: 'Schedules' })).toHaveLength(
          listedSections
        );
      }
    );

    it('schedules a crawl of a site that was never crawled and lists the schedule', async () => {
      await renderPage();
      const created = { id: 'workflow-2', name: 'Web crawl: new.example', enabled: true };
      http.post.mockImplementation(async () => {
        workflows = [created];
        return created;
      });

      const newSchedule = await screen.findByTestId(NEW_SCHEDULE);
      expect(newSchedule).toHaveAttribute('data-telemetry-id', 'webCrawler-webCrawls-newSchedule');
      fireEvent.click(newSchedule);
      // The crawl form behind the modal has path and target inputs of its own.
      const modal = within(await screen.findByTestId(SCHEDULE_MODAL));
      expect(screen.getByTestId('confirmModalConfirmButton')).toBeDisabled();
      fireEvent.change(screen.getByTestId('webCrawlScheduleUrl'), {
        target: { value: ' https://new.example/docs ' },
      });
      fireEvent.change(screen.getByTestId('webCrawlScheduleMaxDepth'), { target: { value: '3' } });
      fireEvent.change(screen.getByTestId('webCrawlScheduleMaxDocuments'), {
        target: { value: '50' },
      });
      fireEvent.change(modal.getByTestId('webCrawlIncludePaths'), {
        target: { value: '/docs, /blog, /docs' },
      });
      fireEvent.change(modal.getByTestId('webCrawlIndexName'), { target: { value: ' docs ' } });
      fireEvent.change(modal.getByTestId('webCrawlSitemapUrls'), {
        target: { value: 'https://new.example/sitemap-docs.xml' },
      });
      confirmEveryTwoHours();

      await waitFor(() => expect(screen.queryByTestId(SCHEDULE_MODAL)).not.toBeInTheDocument());
      expect(http.post).toHaveBeenCalledTimes(1);
      expect(http.post).toHaveBeenCalledWith(WORKFLOW_PATH, {
        body: JSON.stringify({
          yaml: buildWebCrawlWorkflowYaml({
            url: 'https://new.example/docs',
            maxDepth: 3,
            maxDocuments: 50,
            includePaths: ['/docs', '/blog'],
            indexName: 'docs',
            sitemapUrls: ['https://new.example/sitemap-docs.xml'],
            fileExtensions: [],
            every: 2,
            unit: 'h',
          }),
        }),
        version: API_VERSION,
      });
      expect(await screen.findByRole('link', { name: 'Web crawl: new.example' })).toHaveAttribute(
        'href',
        '/app/workflows/workflow-2'
      );
    });

    it("creates a workflow that repeats a crawl's stored values as they are", async () => {
      const stored = {
        includePaths: ['/docs'],
        excludePaths: ['/docs/archive', '/tags'],
        indexName: 'docs',
        seedUrls: ['https://completed.example/blog', 'https://docs.completed.example/x,y'],
        sitemapUrls: ['https://completed.example/sitemap-docs.xml'],
        fileExtensions: [],
      };
      crawls = [runningCrawl, { ...completedCrawl, ...stored }];
      await renderPage();
      http.post.mockResolvedValue({ id: 'workflow-1', name: 'Web crawl', enabled: true });

      const modal = await openScheduleModal();
      expect(modal).toHaveTextContent('crawls https://completed.example/docs again');
      expect(within(modal).queryByTestId('webCrawlScheduleUrl')).not.toBeInTheDocument();
      expect(within(modal).queryByTestId('webCrawlTargets')).not.toBeInTheDocument();
      confirmEveryTwoHours();

      await waitFor(() => expect(screen.queryByTestId(SCHEDULE_MODAL)).not.toBeInTheDocument());
      expect(http.post).toHaveBeenCalledTimes(1);
      expect(http.post).toHaveBeenCalledWith(WORKFLOW_PATH, {
        body: JSON.stringify({
          yaml: buildWebCrawlWorkflowYaml({
            url: 'https://completed.example/docs',
            maxDepth: 4,
            maxDocuments: 120,
            ...stored,
            every: 2,
            unit: 'h',
          }),
        }),
        version: API_VERSION,
      });
    });

    it("keeps the modal open with the server's error, and forgets the error once canceled", async () => {
      await renderPage();
      http.post.mockRejectedValue(createHttpError('Invalid workflow yaml'));
      const modal = await openScheduleModal();

      confirmEveryTwoHours();

      expect(await within(modal).findByText('Invalid workflow yaml')).toBeInTheDocument();
      expect(screen.queryByTestId(ERROR_CALLOUT)).not.toBeInTheDocument();
      await waitFor(() => expect(screen.getByTestId('confirmModalConfirmButton')).toBeEnabled());

      fireEvent.click(screen.getByTestId('confirmModalCancelButton'));
      await waitFor(() => expect(screen.queryByTestId(SCHEDULE_MODAL)).not.toBeInTheDocument());

      const reopenedModal = await openScheduleModal();

      expect(within(reopenedModal).queryByText('Invalid workflow yaml')).not.toBeInTheDocument();
      expect(screen.getByTestId('webCrawlScheduleEvery')).toHaveValue(1);
    });
  });

  describe('schedules section', () => {
    it('explains how to schedule a crawl when there are no schedules', async () => {
      await renderPage();

      await waitFor(() =>
        expect(http.get).toHaveBeenCalledWith(WORKFLOWS_PATH, {
          query: { tags: 'web-crawl', size: 100 },
          version: API_VERSION,
        })
      );
      expect(screen.getByRole('heading', { name: 'Schedules' })).toBeInTheDocument();
      expect(screen.getByTestId('webCrawlsNoSchedules')).toHaveTextContent(
        'No recurring crawls. Schedule one here, or use the schedule action of a crawl to repeat it.'
      );
    });

    it('links every schedule to its workflow and shows whether it is enabled', async () => {
      workflows = [
        { id: 'workflow-1', name: 'Web crawl: https://example.com', enabled: true },
        { id: 'workflow/2', name: 'Web crawl: https://elastic.co', enabled: false },
      ];
      await renderPage();

      const items = within(await screen.findByTestId('webCrawlsSchedules')).getAllByRole(
        'listitem'
      );

      expect(items).toHaveLength(2);
      expect(items[0]).toHaveTextContent('Enabled');
      expect(items[1]).toHaveTextContent('Disabled');
      const enabledLink = within(items[0]).getByRole('link', {
        name: 'Web crawl: https://example.com',
      });
      expect(enabledLink).toHaveAttribute('href', '/app/workflows/workflow-1');
      expect(enabledLink).toHaveAttribute('data-telemetry-id', 'webCrawler-webCrawls-openWorkflow');
      expect(
        within(items[1]).getByRole('link', { name: 'Web crawl: https://elastic.co' })
      ).toHaveAttribute('href', '/app/workflows/workflow%2F2');
      expect(screen.queryByTestId('webCrawlsNoSchedules')).not.toBeInTheDocument();
    });
  });
});
