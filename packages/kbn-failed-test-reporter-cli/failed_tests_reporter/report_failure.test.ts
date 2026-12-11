/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import dedent from 'dedent';

import type { FlakySuiteIssue } from './existing_failed_test_issues';
import type { TestFailure } from './get_failures';
import {
  createFailureIssue,
  extractErrorMessage,
  redactSensitiveGithubFailureText,
  updateFailureIssue,
  updateSuiteIssue,
} from './report_failure';

jest.mock('./github_api');
const { GithubApi } = jest.requireMock('./github_api');

function createGithubApi(comments: Array<{ body: string }> = []) {
  const api = new GithubApi();
  api.getIssueComments.mockResolvedValue(comments);
  return api;
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('redactSensitiveGithubFailureText()', () => {
  it('redacts @elastic.co emails, qa.elastic.cloud hosts, and console.qa.cld.elstc.co', () => {
    const input = dedent`
      Error: Failed to parse SAML response value.
      Most likely the 'fixture-user+alias@elastic.co' user has no access to the cloud deployment.
      Login to console.qa.cld.elstc.co with the user from '.ftr/role_users.json' file and try to load
      https://fixture-depl-abc123.kb.eu-west-1.aws.qa.elastic.cloud in the same window.
    `;

    const out = redactSensitiveGithubFailureText(input);

    expect(out).toContain('<redacted>@elastic.co');
    expect(out).not.toContain('fixture-user+alias@elastic.co');
    expect(out).toContain('Login to <redacted> with');
    expect(out).not.toContain('console.qa.cld.elstc.co');
    expect(out).toContain('<redacted>.qa.elastic.cloud');
    expect(out).not.toContain('fixture-depl-abc123');
  });

  it('redacts bare *.qa.elastic.cloud hostnames without a URL scheme', () => {
    expect(
      redactSensitiveGithubFailureText('open fake-sub.kb.eu-west-1.aws.qa.elastic.cloud in browser')
    ).toBe('open <redacted>.qa.elastic.cloud in browser');
  });

  it('redacts any *.found.no and *.elastic.co hosts and URLs', () => {
    expect(
      redactSensitiveGithubFailureText(
        'open https://fixture-staging.found.no/ then https://fixture-app.elastic.co/'
      )
    ).toBe('open <redacted>.found.no then <redacted>.elastic.co');
    expect(
      redactSensitiveGithubFailureText(
        'Login at fixture-staging.found.no or fixture-app.elastic.co'
      )
    ).toBe('Login at <redacted>.found.no or <redacted>.elastic.co');
    expect(redactSensitiveGithubFailureText('other https://fixture-api.found.no/x')).toBe(
      'other <redacted>.found.no'
    );
  });

  it('redacts the credential from an Authorization header printed as JSON', () => {
    const input = dedent`
      "headers": {
          "kbn-xsrf": "true",
          "authorization": "ApiKey ZmFrZS1pZDpmYWtlLXNlY3JldA==",
          "content-type": "application/json"
      }
    `;

    const out = redactSensitiveGithubFailureText(input);

    expect(out).toContain('"authorization": "ApiKey <redacted>"');
    expect(out).not.toContain('ZmFrZS1pZDpmYWtlLXNlY3JldA==');
    expect(out).toContain('"kbn-xsrf": "true"');
    expect(out).toContain('"content-type": "application/json"');
  });

  it('redacts the credential from a bare Authorization header line', () => {
    expect(redactSensitiveGithubFailureText('Authorization: Bearer fake-token-value')).toBe(
      'Authorization: Bearer <redacted>'
    );
    expect(redactSensitiveGithubFailureText('authorization=Basic Zm9vOmJhcg==')).toBe(
      'authorization=Basic <redacted>'
    );
  });

  it('redacts an Authorization value that carries no recognised scheme', () => {
    expect(redactSensitiveGithubFailureText('"Authorization": "fake-opaque-token"')).toBe(
      '"Authorization": "<redacted>"'
    );
  });

  it('redacts a whole comma-separated credential, not just up to the first comma', () => {
    expect(
      redactSensitiveGithubFailureText(
        'Authorization: Digest username="u", nonce="abc", response="fake-hash"'
      )
    ).toBe('Authorization: Digest <redacted>');
    expect(
      redactSensitiveGithubFailureText(
        'Authorization: AWS4-HMAC-SHA256 Credential=AK/x, SignedHeaders=h, Signature=fake-signature'
      )
    ).toBe('Authorization: AWS4-HMAC-SHA256 <redacted>');
  });

  it('does not let an empty Authorization header consume the line below it', () => {
    expect(redactSensitiveGithubFailureText('Authorization:\nX-Request-Id: abc123')).toBe(
      'Authorization:\nX-Request-Id: abc123'
    );
  });

  it('redacts a JSON Authorization value written on the line after its colon', () => {
    const text = '{\n  "authorization":\n    "ApiKey fake-key"\n}';

    expect(redactSensitiveGithubFailureText(text)).toBe(
      '{\n  "authorization":\n    "ApiKey <redacted>"\n}'
    );
  });

  it('redacts only the credential in an object dump, leaving the other fields intact', () => {
    const text = "{ authorization: 'ApiKey fake-key', statusCode: 403, path: '/api/x' }";

    expect(redactSensitiveGithubFailureText(text)).toBe(
      "{ authorization: 'ApiKey <redacted>', statusCode: 403, path: '/api/x' }"
    );
  });

  it('leaves a wrapped empty Authorization alone instead of redacting the next field name', () => {
    const text = '{\n  "authorization":\n  "X-Request-Id": "abc123"\n}';

    expect(redactSensitiveGithubFailureText(text)).toBe(text);
  });

  it('ignores a property that merely ends in authorization', () => {
    const text = "{ requiresAuthorization: false, statusCode: 403, path: '/api/x' }";

    expect(redactSensitiveGithubFailureText(text)).toBe(text);
  });

  it('still redacts a Proxy-Authorization header', () => {
    expect(redactSensitiveGithubFailureText('Proxy-Authorization: Basic fake-value')).toBe(
      'Proxy-Authorization: Basic <redacted>'
    );
  });

  it('redacts a credential left unterminated by body truncation', () => {
    expect(redactSensitiveGithubFailureText('  "authorization": "ApiKey fake-key')).toBe(
      '  "authorization": "ApiKey <redacted>'
    );
  });

  it('redacts a credential whose username looks like an @elastic.co email', () => {
    const out = redactSensitiveGithubFailureText(
      '{"authorization":"svc-user@elastic.co:fake-password"}'
    );

    expect(out).toBe('{"authorization":"<redacted>"}');
    expect(out).not.toContain('fake-password');
  });

  it('redacts the username and password embedded in a URL', () => {
    expect(
      redactSensitiveGithubFailureText(
        'request to https://fake-user:fake-password@example.com:9200/_search failed'
      )
    ).toBe('request to https://<redacted>@example.com:9200/_search failed');
  });

  it('redacts URL credentials on a host that is itself redacted', () => {
    const out = redactSensitiveGithubFailureText(
      'Request cannot be constructed from a URL that includes credentials: https://fake-user:fake-password@fixture-depl-abc123.kb.eu-west-1.aws.qa.elastic.cloud/api/status'
    );

    expect(out).toBe(
      'Request cannot be constructed from a URL that includes credentials: https://<redacted>@<redacted>.qa.elastic.cloud'
    );
  });

  it('redacts URL credentials that are a lone token or contain an @', () => {
    expect(redactSensitiveGithubFailureText('clone https://fake-token@example.com/repo.git')).toBe(
      'clone https://<redacted>@example.com/repo.git'
    );
    expect(redactSensitiveGithubFailureText('http://fake-user:fake@pass@localhost:5620/')).toBe(
      'http://<redacted>@localhost:5620/'
    );
  });

  it('redacts URL credentials whatever the scheme', () => {
    expect(
      redactSensitiveGithubFailureText('postgres://fake-user:fake-password@db.internal:5432/app')
    ).toBe('postgres://<redacted>@db.internal:5432/app');
  });

  it('leaves a URL without credentials alone, even when an @ follows the host', () => {
    const inPath = 'GET https://example.com/users/@me?contact=someone@example.com';
    const inJson = '{"url":"https://example.com","contact":"someone@example.com"}';

    expect(redactSensitiveGithubFailureText(inPath)).toBe(inPath);
    expect(redactSensitiveGithubFailureText(inJson)).toBe(inJson);
  });

  it('gives the same result when URL credentials are redacted a second time', () => {
    const once = redactSensitiveGithubFailureText(
      'https://fake-user:fake-password@example.com/api'
    );

    expect(redactSensitiveGithubFailureText(once)).toBe(once);
  });
});

describe('createFailureIssue()', () => {
  it('creates new github issue with a details table, failure text, link to issue, and valid metadata', async () => {
    const api = new GithubApi();

    await createFailureIssue(
      'https://build-url',
      {
        classname:
          'Chrome X-Pack UI Functional Tests.x-pack/platform/test/functional/apps/maps/sample_data·js',
        failure: 'this is the failure text',
        name: 'maps app maps loaded from sample data',
        time: '154.378',
        likelyIrrelevant: false,
        commandLine:
          'node scripts/functional_tests --config=x-pack/platform/test/functional/config.ts',
        owners: 'elastic/kibana-presentation',
        testType: 'ftr',
      },
      api,
      'main',
      'kibana-on-merge'
    );

    expect(api.createIssue).toMatchInlineSnapshot(`
      [MockFunction] {
        "calls": Array [
          Array [
            "Failing test: Chrome X-Pack UI Functional Tests.x-pack/platform/test/functional/apps/maps/sample_data·js - maps app maps loaded from sample data",
            "A test failed on a tracked branch

      **Test Details:**

      | Field | Value |
      |-------|-------|
      | Report name | Chrome X-Pack UI Functional Tests |
      | Location | x-pack/platform/test/functional/apps/maps/sample_data.js |
      | Duration | 154.38s |
      | Config path | x-pack/platform/test/functional/config.ts |
      | Code Owners | elastic/kibana-presentation |

      \`\`\`
      this is the failure text
      \`\`\`

      First failure: [kibana-on-merge - main](https://build-url)

      Test history: [passes and failures over time](https://ops.kibana.dev/s/ci/app/dashboards#/view/test-failure-history?_g=(time%3A(from%3Anow-30d%2Cto%3Anow))&_a=(query%3A(language%3Akuery%2Cquery%3A'test.id%20%3A%20%22a390190e0c2e618-b5e69c6ebadcc39%22')))

      <!-- kibanaCiData = {\\"failed-test\\":{\\"test.class\\":\\"Chrome X-Pack UI Functional Tests.x-pack/platform/test/functional/apps/maps/sample_data·js\\",\\"test.name\\":\\"maps app maps loaded from sample data\\",\\"test.failCount\\":1,\\"test.type\\":\\"ftr\\"}} -->",
            Array [
              "failed-test",
              "ftr",
            ],
          ],
        ],
        "results": Array [
          Object {
            "type": "return",
            "value": undefined,
          },
        ],
      }
    `);
  });

  it('uses an explicit file location without changing the failure identity', async () => {
    const api = new GithubApi();
    const classname = 'Jest Tests.x-pack/platform/example/tests';

    await createFailureIssue(
      'https://build-url',
      {
        classname,
        location: 'x-pack/platform/example/tests/example.test.ts',
        failure: 'this is the failure text',
        name: 'test name',
        time: '1.000',
        likelyIrrelevant: false,
        testType: 'jest',
      },
      api,
      'main',
      'kibana-on-merge'
    );

    const [title, body] = api.createIssue.mock.calls[0];
    expect(title).toContain(classname);
    expect(body).toContain('| Location | x-pack/platform/example/tests/example.test.ts |');
    expect(body).toContain(`"test.class":"${classname}"`);
  });

  it.each([
    ['ftr', ['failed-test', 'ftr']],
    ['jest', ['failed-test', 'jest']],
    ['cypress', ['failed-test', 'cypress']],
    [undefined, ['failed-test']],
  ] as const)('labels a %s failure with %j', async (testType, expectedLabels) => {
    const api = new GithubApi();

    await createFailureIssue(
      'https://build-url',
      {
        classname: 'Jest Tests.x-pack/platform/example',
        failure: 'this is the failure text',
        name: 'test name',
        time: '1.000',
        likelyIrrelevant: false,
        testType,
      },
      api,
      'main',
      'kibana-on-merge'
    );

    expect(api.createIssue.mock.calls[0][2]).toEqual(expectedLabels);
  });

  it('normalizes multiple code owners in the details table', async () => {
    const api = new GithubApi();

    await createFailureIssue(
      'https://build-url',
      {
        classname: 'Jest Tests.x-pack/platform/example',
        failure: 'this is the failure text',
        name: 'test name',
        time: '1.000',
        likelyIrrelevant: false,
        owners: 'elastic/team-a,elastic/team-b',
      },
      api,
      'main',
      'kibana-on-merge'
    );

    const [, body] = api.createIssue.mock.calls[0];
    expect(body).toContain('| Code Owners | elastic/team-a, elastic/team-b |');
  });

  it('renders N/A for missing details and omits test.type when unknown', async () => {
    const api = new GithubApi();

    await createFailureIssue(
      'https://build-url',
      {
        classname: 'some.classname',
        failure: 'this is the failure text',
        name: 'test name',
        time: '2018-01-01T01:00:00Z',
        likelyIrrelevant: false,
      },
      api,
      'main',
      'kibana-on-merge'
    );

    expect(api.createIssue).toMatchInlineSnapshot(`
      [MockFunction] {
        "calls": Array [
          Array [
            "Failing test: some.classname - test name",
            "A test failed on a tracked branch

      **Test Details:**

      | Field | Value |
      |-------|-------|
      | Report name | some |
      | Location | classname |
      | Duration | N/A |
      | Config path | N/A |
      | Code Owners | N/A |

      \`\`\`
      this is the failure text
      \`\`\`

      First failure: [kibana-on-merge - main](https://build-url)

      <!-- kibanaCiData = {\\"failed-test\\":{\\"test.class\\":\\"some.classname\\",\\"test.name\\":\\"test name\\",\\"test.failCount\\":1}} -->",
            Array [
              "failed-test",
            ],
          ],
        ],
        "results": Array [
          Object {
            "type": "return",
            "value": undefined,
          },
        ],
      }
    `);
  });

  it('creates new github issue with title prepended', async () => {
    const api = new GithubApi();

    await createFailureIssue(
      'https://build-url',
      {
        classname: 'some.classname',
        failure: 'this is the failure text',
        name: 'test name',
        time: '2018-01-01T01:00:00Z',
        likelyIrrelevant: false,
      },
      api,
      'main',
      'kibana-on-merge',
      '[MKI][QA]'
    );

    const [title, body] = api.createIssue.mock.calls[0];
    expect(title).toBe('Failing test: [MKI][QA] some.classname - test name');
    expect(body).toContain('**Test Details:**');
  });
});

describe('updateFailureIssue()', () => {
  it('adds the history link to an existing FTR issue on its next failure', async () => {
    const api = createGithubApi();
    const classname = 'FTR Tests.x-pack/platform/test/functional/apps/maps/sample_data·js';
    const name = 'maps app maps loaded from sample data';

    await updateFailureIssue(
      'https://build-url',
      {
        classname,
        name,
        github: {
          htmlUrl: 'https://github.com/elastic/kibana/issues/1234',
          number: 1234,
          nodeId: 'abcd',
          body: 'A test failed\n\n<!-- kibanaCiData = {"failed-test":{"test.failCount":2}} -->',
        },
      },
      api,
      'main',
      'kibana-on-merge',
      { classname, name, testType: 'ftr', time: '1', failure: 'failure', likelyIrrelevant: false }
    );

    const [, body] = api.editIssueBodyAndEnsureOpen.mock.calls[0];
    expect(body).toContain('https://ops.kibana.dev/s/ci/app/dashboards#/view/test-failure-history');
    expect(body).toContain('"test.failCount":3');
    expect(api.addIssueComment.mock.calls[0][1]).toContain(
      'https://ops.kibana.dev/s/ci/app/dashboards#/view/test-failure-history'
    );
  });

  it('increments failure count and adds new comment to issue', async () => {
    const api = createGithubApi();

    await updateFailureIssue(
      'https://build-url',
      {
        classname: 'foo',
        name: 'test',
        github: {
          htmlUrl: 'https://github.com/issues/1234',
          number: 1234,
          nodeId: 'abcd',
          body: dedent`
            # existing issue body

            <!-- kibanaCiData = {"failed-test":{"test.failCount":10}} -->"
          `,
        },
      },
      api,
      'main',
      'kibana-on-merge'
    );

    expect(api.editIssueBodyAndEnsureOpen).toMatchInlineSnapshot(`
      [MockFunction] {
        "calls": Array [
          Array [
            1234,
            "# existing issue body

      <!-- kibanaCiData = {\\"failed-test\\":{\\"test.failCount\\":11}} -->\\"",
          ],
        ],
        "results": Array [
          Object {
            "type": "return",
            "value": undefined,
          },
        ],
      }
    `);
    expect(api.addIssueComment).toMatchInlineSnapshot(`
      [MockFunction] {
        "calls": Array [
          Array [
            1234,
            "New failure: [kibana-on-merge - main](https://build-url)",
          ],
        ],
        "results": Array [
          Object {
            "type": "return",
            "value": undefined,
          },
        ],
      }
    `);
    // without a failure object there is no message to compare, so the comment
    // history is not fetched at all
    expect(api.getIssueComments).not.toHaveBeenCalled();
  });

  it('includes new error message in FTR comment when the failure is new', async () => {
    const api = createGithubApi([
      { body: 'New failure: [kibana-on-merge - main](https://old-build-url)' },
    ]);

    await updateFailureIssue(
      'https://build-url',
      {
        classname: 'foo',
        name: 'test',
        github: {
          htmlUrl: 'https://github.com/issues/1234',
          number: 1234,
          nodeId: 'abcd',
          body: dedent`
            # existing issue body

            \`\`\`
            Error: some other previous failure
              at old (/path/to/old.ts:1:1)
            \`\`\`

            <!-- kibanaCiData = {"failed-test":{"test.failCount":10}} -->"
          `,
        },
      },
      api,
      'main',
      'kibana-on-merge',
      {
        classname: 'foo',
        name: 'test',
        failure:
          'Error: expected 200 "OK", got 503 "Service Unavailable"\n  at Test._assertStatus (/node_modules/supertest/lib/test.js:252:14)\n  at Test.assert (/node_modules/supertest/lib/test.js:148:18)',
        time: '1.000',
        likelyIrrelevant: false,
      }
    );

    const comment = api.addIssueComment.mock.calls[0][1] as string;
    // pin down the exact comment format: build link, blank line, message in a code block
    expect(comment).toBe(
      dedent`
        New failure: [kibana-on-merge - main](https://build-url)

        New error message:
        \`\`\`
        Error: expected 200 "OK", got 503 "Service Unavailable"
        \`\`\`
      `
    );
    // only the message is posted, not the stack trace
    expect(comment).not.toContain('at Test._assertStatus');
  });

  it('keeps FTR comment link-only when the failure text is empty', async () => {
    const api = createGithubApi();

    await updateFailureIssue(
      'https://build-url',
      {
        classname: 'foo',
        name: 'test',
        github: {
          htmlUrl: 'https://github.com/issues/1234',
          number: 1234,
          nodeId: 'abcd',
          body: '# existing issue body',
        },
      },
      api,
      'main',
      'kibana-on-merge',
      {
        classname: 'foo',
        name: 'test',
        failure: '',
        time: '1.000',
        likelyIrrelevant: false,
      }
    );

    // nothing to compare: no message block and no "already reported" claim
    expect(api.addIssueComment.mock.calls[0][1]).toBe(
      'New failure: [kibana-on-merge - main](https://build-url)'
    );
  });

  it('matches an error message reported in a later code block, not just the first one', async () => {
    const api = createGithubApi();

    await updateFailureIssue(
      'https://build-url',
      {
        classname: 'foo',
        name: 'test',
        github: {
          htmlUrl: 'https://github.com/issues/1234',
          number: 1234,
          nodeId: 'abcd',
          body: dedent`
            # existing issue body

            \`\`\`
            Error: the original failure
            \`\`\`

            Edited by a human to add another observed error:

            \`\`\`
            Error: expected 200 "OK", got 503 "Service Unavailable"
            \`\`\`

            <!-- kibanaCiData = {"failed-test":{"test.failCount":10}} -->"
          `,
        },
      },
      api,
      'main',
      'kibana-on-merge',
      {
        classname: 'foo',
        name: 'test',
        failure:
          'Error: expected 200 "OK", got 503 "Service Unavailable"\n  at Test._assertStatus (/node_modules/supertest/lib/test.js:252:14)',
        time: '1.000',
        likelyIrrelevant: false,
      }
    );

    expect(api.addIssueComment.mock.calls[0][1]).toBe(
      'New failure: [kibana-on-merge - main](https://build-url)\n\n' +
        'Error message matches a failure already reported on this issue.'
    );
  });

  it('redacts sensitive hosts and emails in the posted error message', async () => {
    const api = createGithubApi();

    await updateFailureIssue(
      'https://build-url',
      {
        classname: 'foo',
        name: 'test',
        github: {
          htmlUrl: 'https://github.com/issues/1234',
          number: 1234,
          nodeId: 'abcd',
          body: '# existing issue body',
        },
      },
      api,
      'main',
      'kibana-on-merge',
      {
        classname: 'foo',
        name: 'test',
        failure:
          'Error: fixture-user@elastic.co could not reach https://fixture-depl.kb.aws.qa.elastic.cloud\n  at login (login.ts:1:1)',
        time: '1.000',
        likelyIrrelevant: false,
      }
    );

    const comment = api.addIssueComment.mock.calls[0][1] as string;
    expect(comment).toContain('<redacted>@elastic.co');
    expect(comment).toContain('<redacted>.qa.elastic.cloud');
    expect(comment).not.toContain('fixture-user@elastic.co');
    expect(comment).not.toContain('fixture-depl');
  });

  it('notes an already reported error message when it matches the issue body', async () => {
    const api = createGithubApi();

    await updateFailureIssue(
      'https://build-url',
      {
        classname: 'foo',
        name: 'test',
        github: {
          htmlUrl: 'https://github.com/issues/1234',
          number: 1234,
          nodeId: 'abcd',
          body: dedent`
            # existing issue body

            \`\`\`
            Error: expected 200 "OK", got 503 "Service Unavailable"
              at Test._assertStatus (/node_modules/supertest/lib/test.js:252:14)
            \`\`\`

            <!-- kibanaCiData = {"failed-test":{"test.failCount":10}} -->"
          `,
        },
      },
      api,
      'main',
      'kibana-on-merge',
      {
        classname: 'foo',
        name: 'test',
        failure:
          'Error: expected 200 "OK", got 503 "Service Unavailable"\n  at Test._assertStatus (/node_modules/supertest/lib/test.js:252:14)',
        time: '1.000',
        likelyIrrelevant: false,
      }
    );

    expect(api.addIssueComment.mock.calls[0][1]).toBe(
      'New failure: [kibana-on-merge - main](https://build-url)\n\n' +
        'Error message matches a failure already reported on this issue.'
    );
  });

  it('notes an already reported error message when it was posted in a previous comment', async () => {
    const api = createGithubApi([
      { body: 'New failure: [kibana-on-merge - main](https://old-build-url)' },
      {
        body: dedent`
          New failure: [kibana-on-merge - main](https://old-build-url)

          New error message:
          \`\`\`
          Error: expected 200 "OK", got 503 "Service Unavailable"
          \`\`\`
        `,
      },
    ]);

    await updateFailureIssue(
      'https://build-url',
      {
        classname: 'foo',
        name: 'test',
        github: {
          htmlUrl: 'https://github.com/issues/1234',
          number: 1234,
          nodeId: 'abcd',
          body: dedent`
            # existing issue body

            \`\`\`
            Error: some other previous failure
            \`\`\`

            <!-- kibanaCiData = {"failed-test":{"test.failCount":10}} -->"
          `,
        },
      },
      api,
      'main',
      'kibana-on-merge',
      {
        classname: 'foo',
        name: 'test',
        failure:
          'Error: expected 200 "OK", got 503 "Service Unavailable"\n  at Test._assertStatus (/node_modules/supertest/lib/test.js:252:14)',
        time: '1.000',
        likelyIrrelevant: false,
      }
    );

    expect(api.addIssueComment.mock.calls[0][1]).toBe(
      'New failure: [kibana-on-merge - main](https://build-url)\n\n' +
        'Error message matches a failure already reported on this issue.'
    );
  });

  it('adds comment with target information for Scout failures', async () => {
    const api = createGithubApi();

    await updateFailureIssue(
      'https://build-url',
      {
        classname: 'scout.suite',
        name: 'scout test',
        github: {
          htmlUrl: 'https://github.com/issues/5678',
          number: 5678,
          nodeId: 'efgh',
          body: dedent`
            # existing issue body

            <!-- kibanaCiData = {"failed-test":{"test.failCount":5}} -->"
          `,
        },
      },
      api,
      'main',
      'kibana-on-merge',
      {
        classname: 'scout.suite',
        name: 'scout test',
        failure: 'test failure',
        time: '2018-01-01T01:00:00Z',
        likelyIrrelevant: false,
        id: 'test-id-123',
        target: 'local-serverless-observability_complete',
        location: '/path/to/test.ts',
        duration: 5000,
        owners: 'team:test',
        commandLine: 'node scripts/playwright test --config=config.ts',
      }
    );

    expect(api.addIssueComment).toMatchInlineSnapshot(`
      [MockFunction] {
        "calls": Array [
          Array [
            5678,
            "New failure for \\"local-serverless-observability_complete\\" target: [kibana-on-merge - main](https://build-url)

      Test history: [passes and failures over time](https://ops.kibana.dev/s/ci/app/dashboards#/view/test-failure-history?_g=(time%3A(from%3Anow-30d%2Cto%3Anow))&_a=(query%3A(language%3Akuery%2Cquery%3A'test.id%20%3A%20%22test-id-123%22')))",
          ],
        ],
        "results": Array [
          Object {
            "type": "return",
            "value": undefined,
          },
        ],
      }
    `);
  });

  it('keeps the dashboard link out of non-main failure comments', async () => {
    const api = createGithubApi();

    await updateFailureIssue(
      'https://build-url',
      {
        classname: 'scout.suite',
        name: 'scout test',
        github: {
          htmlUrl: 'https://github.com/issues/5678',
          number: 5678,
          nodeId: 'efgh',
          body: '# existing issue body',
        },
      },
      api,
      '9.5',
      'kibana-on-merge',
      {
        classname: 'scout.suite',
        name: 'scout test',
        failure: 'test failure',
        time: '1',
        likelyIrrelevant: false,
        id: 'test-id-123',
        target: 'local',
        location: 'test.spec.ts',
        duration: 1000,
        owners: 'elastic/team',
      }
    );

    expect(api.addIssueComment.mock.calls[0][1]).toBe(
      'New failure for "local" target: [kibana-on-merge - 9.5](https://build-url)'
    );
    expect(api.editIssueBodyAndEnsureOpen.mock.calls[0][1]).toContain('Test history:');
  });

  it('does not include new error message when error.message is missing', async () => {
    const api = createGithubApi();

    await updateFailureIssue(
      'https://build-url',
      {
        classname: 'scout.suite',
        name: 'scout test',
        github: {
          htmlUrl: 'https://github.com/issues/9101',
          number: 9101,
          nodeId: 'ijkl',
          body: dedent`
            # existing issue body

            \`\`\`
            Previous error message
            \`\`\`

            <!-- kibanaCiData = {"failed-test":{"test.failCount":5}} -->"
          `,
        },
      },
      api,
      'main',
      'kibana-on-merge',
      {
        classname: 'scout.suite',
        name: 'scout test',
        failure: 'new error stack trace',
        time: '2018-01-01T01:00:00Z',
        likelyIrrelevant: false,
        id: 'test-id-456',
        target: 'local-serverless-observability_complete',
        location: '/path/to/test.ts',
        duration: 5000,
        owners: 'team:test',
      }
    );

    const comment = api.addIssueComment.mock.calls[0][1] as string;
    expect(comment).toContain('New failure for "local-serverless-observability_complete" target');
    expect(comment).not.toContain('New error message');
    // no message was available to compare, so no repeat note either
    expect(comment).not.toContain('already reported on this issue');
  });

  it('notes an already reported error message when error.message matches issue body', async () => {
    const api = createGithubApi();

    await updateFailureIssue(
      'https://build-url',
      {
        classname: 'scout.suite',
        name: 'scout test',
        github: {
          htmlUrl: 'https://github.com/issues/1112',
          number: 1112,
          nodeId: 'mnop',
          body: dedent`
            # existing issue body

            \`\`\`
            TimeoutError: locator.click: Timeout 10000ms exceeded.
              at /path/to/test.ts:42:10
              at async Runner.run (/node_modules/runner.js:100:5)
            \`\`\`

            <!-- kibanaCiData = {"failed-test":{"test.failCount":2}} -->"
          `,
        },
      },
      api,
      'main',
      'kibana-on-merge',
      {
        classname: 'scout.suite',
        name: 'scout test',
        failure:
          'TimeoutError: locator.click: Timeout 10000ms exceeded.\n  at /path/to/test.ts:42:10',
        errorMessage: 'TimeoutError: locator.click: Timeout 10000ms exceeded.',
        time: '2018-01-01T01:00:00Z',
        likelyIrrelevant: false,
        id: 'test-id-1112',
        target: 'local-serverless-observability_complete',
        location: '/path/to/test.ts',
        duration: 5000,
        owners: 'team:test',
      }
    );

    const comment = api.addIssueComment.mock.calls[0][1] as string;
    expect(comment).toContain('New failure for "local-serverless-observability_complete" target');
    expect(comment).not.toContain('New error message');
    expect(comment).toContain('Error message matches a failure already reported on this issue.');
  });

  it('includes new error message when error.message changed', async () => {
    const api = createGithubApi();

    await updateFailureIssue(
      'https://build-url',
      {
        classname: 'scout.suite',
        name: 'scout test',
        github: {
          htmlUrl: 'https://github.com/issues/1213',
          number: 1213,
          nodeId: 'qrst',
          body: dedent`
            # existing issue body

            \`\`\`
            Previous error message
            \`\`\`

            <!-- kibanaCiData = {"failed-test":{"test.failCount":3}} -->"
          `,
        },
      },
      api,
      'main',
      'kibana-on-merge',
      {
        classname: 'scout.suite',
        name: 'scout test',
        failure: 'new error stack trace',
        errorMessage: 'TimeoutError: locator.click: Timeout 10000ms exceeded.',
        time: '2018-01-01T01:00:00Z',
        likelyIrrelevant: false,
        id: 'test-id-1213',
        target: 'local-serverless-observability_complete',
        location: '/path/to/test.ts',
        duration: 5000,
        owners: 'team:test',
      }
    );

    // Pin down the order of the build link, history link, and new error message.
    expect(api.addIssueComment.mock.calls[0][1]).toBe(
      dedent`
        New failure for "local-serverless-observability_complete" target: [kibana-on-merge - main](https://build-url)

        Test history: [passes and failures over time](https://ops.kibana.dev/s/ci/app/dashboards#/view/test-failure-history?_g=(time%3A(from%3Anow-30d%2Cto%3Anow))&_a=(query%3A(language%3Akuery%2Cquery%3A'test.id%20%3A%20%22test-id-1213%22')))

        New error message:
        \`\`\`
        TimeoutError: locator.click: Timeout 10000ms exceeded.
        \`\`\`
      `
    );
  });

  it('notes an already reported error message when it was posted in a previous Scout comment', async () => {
    const api = createGithubApi([
      {
        body: dedent`
          New failure for "local-serverless-observability_complete" target: [kibana-on-merge - main](https://old-build-url)

          New error message:
          \`\`\`
          TimeoutError: locator.click: Timeout 10000ms exceeded.
          \`\`\`
        `,
      },
    ]);

    await updateFailureIssue(
      'https://build-url',
      {
        classname: 'scout.suite',
        name: 'scout test',
        github: {
          htmlUrl: 'https://github.com/issues/1415',
          number: 1415,
          nodeId: 'uvwx',
          body: dedent`
            # existing issue body

            \`\`\`
            Previous error message
            \`\`\`

            <!-- kibanaCiData = {"failed-test":{"test.failCount":3}} -->"
          `,
        },
      },
      api,
      'main',
      'kibana-on-merge',
      {
        classname: 'scout.suite',
        name: 'scout test',
        failure: 'new error stack trace',
        errorMessage: 'TimeoutError: locator.click: Timeout 10000ms exceeded.',
        time: '2018-01-01T01:00:00Z',
        likelyIrrelevant: false,
        id: 'test-id-1415',
        target: 'local-serverless-observability_complete',
        location: '/path/to/test.ts',
        duration: 5000,
        owners: 'team:test',
      }
    );

    const comment = api.addIssueComment.mock.calls[0][1] as string;
    expect(comment).toContain('New failure for "local-serverless-observability_complete" target');
    expect(comment).not.toContain('New error message');
    expect(comment).toContain('Error message matches a failure already reported on this issue.');
  });
});

describe('extractErrorMessage()', () => {
  it('returns the text before the first stack-frame line', () => {
    const failure = dedent`
      Error: retry.tryWithRetries reached the limit of attempts
      waiting for element to be visible
        at onFailure (retry_for_success.ts:17:9)
        at retryForSuccess (retry_for_success.ts:59:13)
    `;

    expect(extractErrorMessage(failure)).toBe(
      'Error: retry.tryWithRetries reached the limit of attempts\nwaiting for element to be visible'
    );
  });

  it('returns the full text when there are no stack-frame lines', () => {
    expect(extractErrorMessage('some failure text without a stack\nsecond line')).toBe(
      'some failure text without a stack\nsecond line'
    );
  });

  it('falls back to the full text when the blob starts with stack frames', () => {
    const failure = '  at onFailure (retry_for_success.ts:17:9)\n  at retryForSuccess (rfs.ts:5:1)';
    expect(extractErrorMessage(failure)).toBe(failure.trim());
  });
});

describe('createFailureIssue() - Scout failures', () => {
  it('creates new github issue with Scout-specific details and labels', async () => {
    const api = new GithubApi();

    await createFailureIssue(
      'https://build-url',
      {
        classname: 'scout.suite',
        name: 'scout test name',
        failure: 'this is the scout failure text',
        time: '2018-01-01T01:00:00Z',
        likelyIrrelevant: false,
        id: 'test-id-123',
        target: 'local-serverless-observability_complete',
        location: '/path/to/test.ts',
        duration: 5000,
        owners: 'team:test',
        commandLine: 'node scripts/playwright test --config config.ts',
      },
      api,
      'main',
      'kibana-on-merge'
    );

    expect(api.createIssue).toMatchInlineSnapshot(`
      [MockFunction] {
        "calls": Array [
          Array [
            "Failing test: scout.suite - scout test name",
            "A test failed on a tracked branch

      **Scout Test Details:**

      | Field | Value |
      |-------|-------|
      | Test ID | test-id-123 |
      | Target | local-serverless-observability_complete |
      | Location | /path/to/test.ts |
      | Duration | 5.00s |
      | Module | N/A |
      | Config path | config.ts |
      | Code Owners | team:test |

      \`\`\`
      this is the scout failure text
      \`\`\`

      First failure: [kibana-on-merge - main](https://build-url)

      Test history: [passes and failures over time](https://ops.kibana.dev/s/ci/app/dashboards#/view/test-failure-history?_g=(time%3A(from%3Anow-30d%2Cto%3Anow))&_a=(query%3A(language%3Akuery%2Cquery%3A'test.id%20%3A%20%22test-id-123%22')))

      <!-- kibanaCiData = {\\"failed-test\\":{\\"test.class\\":\\"scout.suite\\",\\"test.name\\":\\"scout test name\\",\\"test.failCount\\":1,\\"test.type\\":\\"scout\\"}} -->",
            Array [
              "failed-test",
              "scout-playwright",
            ],
          ],
        ],
        "results": Array [
          Object {
            "type": "return",
            "value": undefined,
          },
        ],
      }
    `);
  });

  it('creates Scout issue with kibanaModule information', async () => {
    const api = new GithubApi();

    await createFailureIssue(
      'https://build-url',
      {
        classname: 'scout.suite',
        name: 'scout test name',
        failure: 'scout failure',
        time: '2018-01-01T01:00:00Z',
        likelyIrrelevant: false,
        id: 'test-id-456',
        target: 'serverless=es',
        location: '/path/to/test.ts',
        duration: 3000,
        owners: 'team:test',
        commandLine: 'node scripts/playwright test',
        kibanaModule: {
          id: 'test-module',
          type: 'plugin',
          visibility: 'public',
          group: 'test-group',
        },
      },
      api,
      'main',
      'kibana-on-merge'
    );

    const callArgs = api.createIssue.mock.calls[0];
    const body = callArgs[1];
    expect(body).toContain('| Module | test-module (plugin) |');
    expect(body).toContain('"test.type":"scout"');
    expect(callArgs[2]).toEqual(['failed-test', 'scout-playwright']);
  });

  it('creates Scout issue with screenshot information when attachments are available', async () => {
    const api = new GithubApi();

    await createFailureIssue(
      'https://build-url',
      {
        classname: 'scout.suite',
        name: 'scout test name',
        failure: 'scout failure',
        time: '2018-01-01T01:00:00Z',
        likelyIrrelevant: false,
        id: 'test-id-789',
        target: 'local-serverless-observability_complete',
        location: '/path/to/test.ts',
        duration: 2000,
        owners: 'team:test',
        attachments: [
          {
            name: 'screenshot.png',
            contentType: 'image/png',
          },
        ],
      },
      api,
      'main',
      'kibana-on-merge'
    );

    const callArgs = api.createIssue.mock.calls[0];
    const body = callArgs[1];
    expect(body).toContain(
      'Failure screenshots are available in the Buildkite HTML report and artifacts.'
    );
  });

  it('does not include screenshot information when no image attachments', async () => {
    const api = new GithubApi();

    await createFailureIssue(
      'https://build-url',
      {
        classname: 'scout.suite',
        name: 'scout test name',
        failure: 'scout failure',
        time: '2018-01-01T01:00:00Z',
        likelyIrrelevant: false,
        id: 'test-id-789',
        target: 'local-serverless-observability_complete',
        location: '/path/to/test.ts',
        duration: 2000,
        owners: 'team:test',
        attachments: [
          {
            name: 'trace.zip',
            contentType: 'application/zip',
          },
        ],
      },
      api,
      'main',
      'kibana-on-merge'
    );

    const callArgs = api.createIssue.mock.calls[0];
    const body = callArgs[1];
    expect(body).not.toContain(
      'Failure screenshots are available in the Buildkite HTML report and artifacts.'
    );
  });
});

describe('updateSuiteIssue()', () => {
  const FTR_FILE = 'x-pack/test/functional/apps/maps/group1/maps_app.ts';
  const SUITE_METADATA =
    '{"flaky-test-suite":{"suite.filePath":"x-pack/test/functional/apps/maps/group1/maps_app.ts","report.count":3}}';
  const suiteIssue = (body: string): FlakySuiteIssue => ({
    kind: 'suite',
    suite: { filePath: FTR_FILE, title: 'maps app sample data', testIds: [] },
    github: {
      htmlUrl: 'https://github.com/elastic/kibana/issues/9000',
      number: 9000,
      nodeId: 'suite-node',
      state: 'closed',
      body,
    },
  });

  it('counts the failure in its own metadata, without reopening the issue or commenting', async () => {
    const api = createGithubApi();

    const { newCount } = await updateSuiteIssue(
      suiteIssue(`Flaky suite\n\n<!-- kibanaCiData = ${SUITE_METADATA} -->`),
      api
    );

    expect(newCount).toBe(1);
    // the daily report's metadata is untouched, the count sits next to it
    expect(api.editIssue).toHaveBeenCalledWith(9000, {
      body: `Flaky suite\n\n<!-- kibanaCiData = ${SUITE_METADATA.slice(
        0,
        -1
      )},"failed-test":{"test.failCount":1}} -->`,
    });
    expect(api.editIssueBodyAndEnsureOpen).not.toHaveBeenCalled();
    expect(api.addIssueComment).not.toHaveBeenCalled();
  });

  it('counts on the body GitHub has now rather than on the ci-stats copy', async () => {
    const api = createGithubApi();
    api.getIssue.mockResolvedValue({
      number: 9000,
      body: 'Flaky suite\n\n<!-- kibanaCiData = {"failed-test":{"test.failCount":7}} -->',
    });

    const { newCount, newBody } = await updateSuiteIssue(
      suiteIssue('Flaky suite\n\n<!-- kibanaCiData = {"failed-test":{"test.failCount":2}} -->'),
      api
    );

    expect(newCount).toBe(8);
    expect(newBody).toContain('"test.failCount":8');
  });

  describe('in a job without the consistent failure check', () => {
    const ftrFailure: TestFailure = {
      classname: `Chrome X-Pack UI Functional Tests.${FTR_FILE.replace(/\./g, '·')}`,
      name: 'maps app sample data ecommerce should load the layers',
      testType: 'ftr',
      time: '1',
      failure: 'Error: expected 3 layers, got 2',
      likelyIrrelevant: false,
    };

    it('also reopens the issue and names the test in the comment', async () => {
      const api = createGithubApi();

      const { newCount } = await updateSuiteIssue(
        suiteIssue(`Flaky suite\n\n<!-- kibanaCiData = ${SUITE_METADATA} -->`),
        api,
        {
          buildUrl: 'https://build-url',
          branch: 'main',
          pipeline: 'kibana-fips-daily',
          failure: ftrFailure,
        }
      );

      expect(newCount).toBe(1);
      const [number, body] = api.editIssueBodyAndEnsureOpen.mock.calls[0];
      expect(number).toBe(9000);
      expect(body).toContain('"failed-test":{"test.failCount":1}');
      expect(body).not.toContain('Test history:');
      expect(api.editIssue).not.toHaveBeenCalled();
      const [, comment] = api.addIssueComment.mock.calls[0];
      expect(comment.split('\n')[0]).toBe(
        'New failure of `maps app sample data ecommerce should load the layers`: [kibana-fips-daily - main](https://build-url)'
      );
      // the per-test history link belongs in the comment, not in the suite's body
      expect(comment).toContain('Test history: [passes and failures over time](');
      expect(comment).toContain('New error message:\n```\nError: expected 3 layers, got 2\n```');
    });

    it('names a Scout test by its describe block and title, with the target', async () => {
      const api = createGithubApi();

      await updateSuiteIssue(suiteIssue('Flaky suite'), api, {
        buildUrl: 'https://build-url',
        branch: '8.19',
        pipeline: 'kibana-fips-daily',
        failure: {
          classname: 'Attachments',
          name: 'uploads a file',
          failure: 'test failure',
          errorMessage: 'Error: upload timed out',
          time: '2018-01-01T01:00:00Z',
          likelyIrrelevant: false,
          id: 'test-id-123',
          target: 'stateful',
          location: 'x-pack/test/scout/ui/tests/attachments.spec.ts',
          duration: 5000,
          owners: 'team:test',
          commandLine: 'node scripts/playwright test --config=config.ts',
        },
      });

      expect(api.addIssueComment.mock.calls[0][1]).toBe(
        'New failure of `Attachments uploads a file` for "stateful" target: [kibana-fips-daily - 8.19](https://build-url)\n\n' +
          'New error message:\n```\nError: upload timed out\n```'
      );
    });
  });
});
