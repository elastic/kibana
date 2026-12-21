/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';
import { DEFAULT_INPUT_VALUE } from '../../../../common/constants';
import { test } from '../fixtures';

const SCROLL_ATTEMPT_TIMEOUT_MS = 1_000;

const stripWhitespace = (value: string) => value.replace(/\s/g, '');

// Unique per worker so parallel workers cannot collide on the index name.
const multiRequestIndexName = (workerIndex: number) => `console-core-multi-request-${workerIndex}`;
const defaultRequestsIndexName = (workerIndex: number) =>
  `console-core-default-requests-${workerIndex}`;

test.describe('Console core', { tag: tags.deploymentAgnostic }, () => {
  test.beforeEach(async ({ browserAuth, pageObjects }) => {
    await browserAuth.loginAsAdmin();
    await pageObjects.console.goto();
    await pageObjects.console.skipTourIfExists();
  });

  // A leftover index would make the next run's PUT fail.
  test.afterEach(async ({ esClient }, testInfo) => {
    await esClient.indices.delete(
      {
        index: [
          defaultRequestsIndexName(testInfo.workerIndex),
          multiRequestIndexName(testInfo.workerIndex),
        ],
        ignore_unavailable: true,
      },
      { ignore: [404] }
    );
  });

  test('opens on the Shell tab with the default request and an empty output panel', async ({
    page,
    pageObjects,
  }) => {
    await test.step('the editor is preloaded with the welcome request', async () => {
      const editorText = await pageObjects.console.getEditorText();
      const rendered = stripWhitespace(editorText);
      // Monaco only renders the lines in the viewport, so the editor holds a prefix
      // of the default value rather than all of it. Assert non-empty first: every
      // string contains '', so an unread editor would otherwise pass toContain.
      expect(rendered).not.toBe('');
      expect(stripWhitespace(DEFAULT_INPUT_VALUE)).toContain(rendered);
    });

    await test.step('the output panel starts in its empty state', async () => {
      await expect(pageObjects.console.outputPanelEmptyState).toBeVisible();
    });

    await test.step('the shell view has no accessibility violations', async () => {
      const { violations } = await page.checkA11y({
        include: ['[data-test-subj="consolePanel"]'],
      });
      expect(violations).toStrictEqual([]);
    });
  });

  test('runs the default requests and leaves the empty state behind', async ({ pageObjects }) => {
    await pageObjects.console.clearEditorText();
    await pageObjects.console.enterText(
      DEFAULT_INPUT_VALUE.replaceAll('my-index', defaultRequestsIndexName(test.info().workerIndex))
    );
    await pageObjects.console.selectAllRequests();
    await pageObjects.console.sendRequest();

    // Console can scroll the output back to the top as the later responses land.
    await expect(async () => {
      await pageObjects.console.scrollOutputToBottom();
      await expect(pageObjects.console.outputEditorContent).toContainText('"timed_out": false', {
        timeout: SCROLL_ATTEMPT_TIMEOUT_MS,
      });
    }).toPass({ timeout: 10_000 });
    await expect(pageObjects.console.outputPanelEmptyState).toBeHidden();
  });

  test('resizes the editor with the window', async ({ page, pageObjects }) => {
    // Keep #app-main-container above the `l` (992px) horizontal-split threshold with the nav open
    // so shrinking the window narrows the side-by-side editor instead of stacking it to 100% width.
    await page.setViewportSize({ width: 1500, height: 1100 });
    const initialSize = await pageObjects.console.inputEditor.boundingBox();
    // A visible editor always has a box; assert it here so a missing one fails clearly.
    expect(initialSize).not.toBeNull();

    await page.setViewportSize({ width: 1260, height: 1100 });
    await expect
      .poll(async () => (await pageObjects.console.inputEditor.boundingBox())?.width)
      .toBeLessThan(initialSize?.width ?? 0);
  });

  test('clears the input editor', async ({ pageObjects }) => {
    await pageObjects.console.clearEditorText();
    await pageObjects.console.enterText('GET _all');
    expect(await pageObjects.console.getEditorText()).toBe('GET _all');

    await pageObjects.console.clickClearInput();
    // The click clears the model asynchronously, via a React re-render, so retry the read.
    await expect.poll(() => pageObjects.console.getEditorText()).toBe('');
  });

  test('sends a request written with a mixed case method', async ({ pageObjects }) => {
    await pageObjects.console.clearEditorText();
    await pageObjects.console.enterText('Get /');
    await pageObjects.console.sendRequest();

    expect(await pageObjects.console.getResponseStatus()).toBe(200);
  });

  test('sends a request to the Kibana API with the kbn: prefix', async ({ pageObjects }) => {
    await pageObjects.console.clearEditorText();
    await pageObjects.console.enterText('GET kbn:/api/spaces/space');
    await pageObjects.console.sendRequest();

    await expect(pageObjects.console.outputEditorContent).toContainText('"name": "Default"');
  });

  test('sends a request with query params', async ({ pageObjects }) => {
    await pageObjects.console.clearEditorText();
    await pageObjects.console.enterText('GET _cat/aliases?format=json&v=true&pretty=true');
    await pageObjects.console.sendRequest();

    expect(await pageObjects.console.getResponseStatus()).toBe(200);
  });

  test('prefixes each response of a multi-request run with its input line number', async ({
    pageObjects,
  }) => {
    const indexName = multiRequestIndexName(test.info().workerIndex);

    await pageObjects.console.clearEditorText();
    // The leading newline keeps the requests on lines 2 and 3, which is what the
    // response comments report.
    await pageObjects.console.enterText(`\nPUT ${indexName}\nDELETE ${indexName}`);
    await pageObjects.console.selectAllRequests();
    await pageObjects.console.sendRequest();

    await expect(pageObjects.console.outputEditorContent).toContainText(
      `# 2: PUT ${indexName} [200 OK]`
    );
    await expect(pageObjects.console.outputEditorContent).toContainText(
      `# 3: DELETE ${indexName} [200 OK]`
    );
  });

  test('reports the line number of each repeated request in the output', async ({
    pageObjects,
  }) => {
    await pageObjects.console.clearEditorText();
    // `size=0` drops the hit documents, so neither response grows with whatever other
    // suites left behind in the shared CI cluster — a full-sized first response pushes the
    // second one further below the fold than `scrollOutputToBottom` can reach.
    await pageObjects.console.enterText('\nGET /_search?size=0\nGET /_search?size=0');
    await pageObjects.console.selectAllRequests();
    await pageObjects.console.sendRequest();

    await expect(pageObjects.console.outputEditorContent).toContainText(
      '# 2: GET /_search?size=0 [200 OK]'
    );
    // The second response starts below the fold of the output panel, and Monaco only
    // renders the lines in the viewport, so bring it into view before asserting on it.
    await pageObjects.console.scrollOutputToBottom();
    await expect(pageObjects.console.outputEditorContent).toContainText(
      '# 3: GET /_search?size=0 [200 OK]'
    );
  });

  test('clears the console output', async ({ pageObjects }) => {
    await pageObjects.console.clearEditorText();
    await pageObjects.console.enterText('GET /_search?pretty');
    await pageObjects.console.sendRequest();
    await expect(pageObjects.console.outputEditorContent).toContainText('"successful"');

    await pageObjects.console.clickClearOutput();

    await expect(pageObjects.console.outputPanelEmptyState).toBeVisible();
  });

  test('keeps the actions menu reachable when the first request line is off screen', async ({
    page,
    pageObjects,
  }) => {
    await pageObjects.console.clearEditorText();
    await pageObjects.console.enterText(`PUT _ingest/pipeline/testme
        {
          "processors": [
            {
              "inference": {
                "model_id": "azure_openai_embeddings",
                "input_output": {
                  "input_field": "body_content",
                  "output_field": "body_content_vector"
                },
                "if": "ctx?.body_content!=null",
                "ignore_failure": true,
                 "on_failure": [
                  {
                    "append": {
                      "field": "_source._ingest.inference_errors",
                      "allow_duplicates": false,
                      "value": [
                        {
                          "message": "...",
                          "pipeline": "ml-inference-search-edf-azureopenai-embeddings",
                          "timestamp": "{{{ _ingest.timestamp }}}"
                        }
                      ]
                    }
                  }
                ]
              }
            }
          ]
      }`);

    // Shrink the window so the first line of the request scrolls out of the viewport.
    await page.setViewportSize({ width: 1300, height: 500 });

    await expect(pageObjects.console.sendRequestButton).toBeVisible();
  });

  test('shows OK when the response is a 200 with an empty body', async ({ pageObjects }) => {
    await pageObjects.console.clearEditorText();
    // `HEAD /` always answers 200 with no body, and mutates nothing.
    await pageObjects.console.enterText('HEAD /');
    await pageObjects.console.sendRequest();

    await expect(pageObjects.console.outputEditorContent).toContainText('OK');
  });

  test('shows the error body when the request fails', async ({ pageObjects }) => {
    await pageObjects.console.clearEditorText();
    await pageObjects.console.enterText(
      'POST kbn:/api/alerting/rule/3603c386-9102-4c74-800d-2242e52bec98\n' +
        '{\n' +
        '  "name": "Alert on status change",\n' +
        '  "rule_type_id": ".es-querya"\n' +
        '}'
    );
    await pageObjects.console.sendRequest();

    await expect(pageObjects.console.outputEditorContent).toContainText('"statusCode": 400');
  });
});
