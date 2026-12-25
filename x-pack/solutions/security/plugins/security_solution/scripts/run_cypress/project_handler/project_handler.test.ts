/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolingLog } from '@kbn/tooling-log';
import { CloudHandler } from './cloud_project_handler';
import type {
  CreateProjectRequestBody,
  ProductType,
  Project,
  ProjectHandler,
} from './project_handler';
import { ProxyHandler } from './proxy_project_handler';

const KIBANA_IMAGE = 'docker.elastic.co/kibana-ci/kibana-serverless:git-16454ea716d9';
const ELASTICSEARCH_IMAGE =
  'docker.elastic.co/elasticsearch-ci/elasticsearch-serverless:git-0123456789ab';
const COMMIT = 'abcdef0123456789abcdef0123456789abcdef01';
const KIBANA_IMAGE_FROM_COMMIT = 'docker.elastic.co/kibana-ci/kibana-serverless:git-abcdef012345';
const OTHER_COMMIT = '9876543210fedcba9876543210fedcba98765432';
const KIBANA_IMAGE_FROM_OTHER_COMMIT =
  'docker.elastic.co/kibana-ci/kibana-serverless:git-9876543210fe';

const PRODUCT_TYPES: ProductType[] = [{ product_line: 'security', product_tier: 'complete' }];

const IMAGE_OVERRIDE_ENV_VARS = [
  'ELASTICSEARCH_DOCKER_IMAGE',
  'KIBANA_DOCKER_IMAGE',
  'KIBANA_MKI_IMAGE_COMMIT',
  'KIBANA_MKI_QUALITY_GATE',
  'KIBANA_MKI_QUALITY_GATE_MONITORING',
] as const;

interface HandlerCase {
  name: string;
  createHandler: () => ProjectHandler;
  responseBody: object;
  expectedUrl: string;
  expectedAuthorization: string;
  expectedProject: Project;
}

const handlerCases: HandlerCase[] = [
  {
    name: 'CloudHandler',
    createHandler: () => new CloudHandler('api-key', 'https://cloud.test'),
    responseBody: {
      name: 'test-project',
      id: 'project-id',
      region_id: 'aws-eu-west-1',
      endpoints: { elasticsearch: 'https://es.test', kibana: 'https://kb.test' },
      type: 'security',
    },
    expectedUrl: 'https://cloud.test/api/v1/serverless/projects/security',
    expectedAuthorization: 'ApiKey api-key',
    expectedProject: {
      name: 'test-project',
      id: 'project-id',
      region: 'aws-eu-west-1',
      es_url: 'https://es.test:443',
      kb_url: 'https://kb.test:443',
      product: 'security',
    },
  },
  {
    name: 'ProxyHandler',
    createHandler: () => new ProxyHandler('https://proxy.test', 'client-id', 'secret'),
    responseBody: {
      name: 'test-project',
      project_id: 'project-id',
      region_id: 'aws-eu-west-1',
      elasticsearch_endpoint: 'https://es.test',
      kibana_endpoint: 'https://kb.test',
      project_type: 'security',
      id: 1,
      organization_id: 2,
      organization_name: 'test-org',
    },
    expectedUrl: 'https://proxy.test/projects',
    expectedAuthorization: `Basic ${btoa('client-id:secret')}`,
    expectedProject: {
      name: 'test-project',
      id: 'project-id',
      region: 'aws-eu-west-1',
      es_url: 'https://es.test:443',
      kb_url: 'https://kb.test:443',
      product: 'security',
      proxy_id: 1,
      proxy_org_id: 2,
      proxy_org_name: 'test-org',
    },
  },
];

const mockedFetch = jest.spyOn(global, 'fetch');

const getCreateProjectRequest = () => {
  expect(mockedFetch).toHaveBeenCalledTimes(1);
  const [url, init] = mockedFetch.mock.calls[0];
  if (typeof init?.body !== 'string') {
    throw new Error('Expected the create project request to have a JSON body');
  }
  const body: CreateProjectRequestBody = JSON.parse(init.body);
  return { url, method: init.method, headers: new Headers(init.headers), body };
};

describe.each(handlerCases)(
  '$name project creation',
  ({ createHandler, responseBody, expectedUrl, expectedAuthorization, expectedProject }) => {
    const originalEnv = process.env;
    let handler: ProjectHandler;
    let warningSpy: jest.SpyInstance;
    let errorSpy: jest.SpyInstance;

    // Creates a project and returns the overrides which were requested for it.
    const createProjectAndGetOverrides = async (commit?: string) => {
      const project = await handler.createSecurityProject('test-project', undefined, commit);

      expect(project).toEqual(expectedProject);
      expect(errorSpy).not.toHaveBeenCalled();

      return getCreateProjectRequest().body.overrides;
    };

    beforeEach(() => {
      jest.resetAllMocks();
      mockedFetch.mockImplementation(
        async () => new Response(JSON.stringify(responseBody), { status: 200 })
      );

      process.env = { ...originalEnv };
      for (const envVar of IMAGE_OVERRIDE_ENV_VARS) {
        delete process.env[envVar];
      }

      handler = createHandler();
      handler.log = new ToolingLog();
      warningSpy = jest.spyOn(handler.log, 'warning');
      errorSpy = jest.spyOn(handler.log, 'error');
    });

    afterEach(() => {
      process.env = originalEnv;
    });

    describe('request', () => {
      it('creates the project and returns its details', async () => {
        const project = await handler.createSecurityProject('test-project', PRODUCT_TYPES);

        expect(project).toEqual(expectedProject);

        const { url, method, headers, body } = getCreateProjectRequest();
        expect(url).toBe(expectedUrl);
        expect(method).toBe('POST');
        expect(headers.get('Authorization')).toBe(expectedAuthorization);
        expect(headers.get('Content-Type')).toBe('application/json');
        expect(body).toEqual({
          name: 'test-project',
          region_id: 'aws-eu-west-1',
          product_types: PRODUCT_TYPES,
        });
      });

      it('sends the image overrides together with the product types', async () => {
        process.env.ELASTICSEARCH_DOCKER_IMAGE = ELASTICSEARCH_IMAGE;
        process.env.KIBANA_DOCKER_IMAGE = KIBANA_IMAGE;

        await handler.createSecurityProject('test-project', PRODUCT_TYPES);

        expect(getCreateProjectRequest().body).toEqual({
          name: 'test-project',
          region_id: 'aws-eu-west-1',
          product_types: PRODUCT_TYPES,
          overrides: {
            kibana: { docker_image: KIBANA_IMAGE },
            elasticsearch: { docker_image: ELASTICSEARCH_IMAGE },
          },
        });
      });

      it('returns no project and logs the error when the project cannot be created', async () => {
        process.env.ELASTICSEARCH_DOCKER_IMAGE = ELASTICSEARCH_IMAGE;
        mockedFetch.mockImplementation(
          async () => new Response('the image could not be found', { status: 400 })
        );

        const project = await handler.createSecurityProject('test-project');

        expect(project).toBeUndefined();
        expect(errorSpy).toHaveBeenCalledWith('400:the image could not be found');
      });
    });

    describe('Elasticsearch image', () => {
      it('sends no overrides when no image is requested', async () => {
        expect(await createProjectAndGetOverrides()).toBeUndefined();
      });

      it('overrides the Elasticsearch image with ELASTICSEARCH_DOCKER_IMAGE', async () => {
        process.env.ELASTICSEARCH_DOCKER_IMAGE = ELASTICSEARCH_IMAGE;

        expect(await createProjectAndGetOverrides()).toEqual({
          elasticsearch: { docker_image: ELASTICSEARCH_IMAGE },
        });
      });

      it('sends no overrides when ELASTICSEARCH_DOCKER_IMAGE is empty', async () => {
        process.env.ELASTICSEARCH_DOCKER_IMAGE = '';

        expect(await createProjectAndGetOverrides()).toBeUndefined();
      });

      it('overrides both images when both variables are set', async () => {
        process.env.ELASTICSEARCH_DOCKER_IMAGE = ELASTICSEARCH_IMAGE;
        process.env.KIBANA_DOCKER_IMAGE = KIBANA_IMAGE;

        expect(await createProjectAndGetOverrides()).toEqual({
          kibana: { docker_image: KIBANA_IMAGE },
          elasticsearch: { docker_image: ELASTICSEARCH_IMAGE },
        });
      });

      it('keeps the Kibana image built from KIBANA_MKI_IMAGE_COMMIT', async () => {
        process.env.ELASTICSEARCH_DOCKER_IMAGE = ELASTICSEARCH_IMAGE;
        process.env.KIBANA_MKI_IMAGE_COMMIT = COMMIT;

        expect(await createProjectAndGetOverrides()).toEqual({
          kibana: { docker_image: KIBANA_IMAGE_FROM_COMMIT },
          elasticsearch: { docker_image: ELASTICSEARCH_IMAGE },
        });
      });

      it('keeps the Kibana image built from the commit argument', async () => {
        process.env.ELASTICSEARCH_DOCKER_IMAGE = ELASTICSEARCH_IMAGE;

        expect(await createProjectAndGetOverrides(COMMIT)).toEqual({
          kibana: { docker_image: KIBANA_IMAGE_FROM_COMMIT },
          elasticsearch: { docker_image: ELASTICSEARCH_IMAGE },
        });
      });
    });

    describe('Kibana image', () => {
      it('overrides only the Kibana image with KIBANA_DOCKER_IMAGE', async () => {
        process.env.KIBANA_DOCKER_IMAGE = KIBANA_IMAGE;

        expect(await createProjectAndGetOverrides()).toEqual({
          kibana: { docker_image: KIBANA_IMAGE },
        });
      });

      it('builds the Kibana image from KIBANA_MKI_IMAGE_COMMIT', async () => {
        process.env.KIBANA_MKI_IMAGE_COMMIT = COMMIT;

        expect(await createProjectAndGetOverrides()).toEqual({
          kibana: { docker_image: KIBANA_IMAGE_FROM_COMMIT },
        });
      });

      it('builds the Kibana image from the commit argument', async () => {
        expect(await createProjectAndGetOverrides(COMMIT)).toEqual({
          kibana: { docker_image: KIBANA_IMAGE_FROM_COMMIT },
        });
      });

      it('prefers KIBANA_DOCKER_IMAGE over the commit argument and KIBANA_MKI_IMAGE_COMMIT', async () => {
        process.env.KIBANA_DOCKER_IMAGE = KIBANA_IMAGE;
        process.env.KIBANA_MKI_IMAGE_COMMIT = OTHER_COMMIT;

        expect(await createProjectAndGetOverrides(COMMIT)).toEqual({
          kibana: { docker_image: KIBANA_IMAGE },
        });
      });

      it('prefers the commit argument over KIBANA_MKI_IMAGE_COMMIT', async () => {
        process.env.KIBANA_MKI_IMAGE_COMMIT = OTHER_COMMIT;

        expect(await createProjectAndGetOverrides(COMMIT)).toEqual({
          kibana: { docker_image: KIBANA_IMAGE_FROM_COMMIT },
        });
      });

      it('falls back to KIBANA_MKI_IMAGE_COMMIT when the commit argument is empty', async () => {
        process.env.KIBANA_MKI_IMAGE_COMMIT = OTHER_COMMIT;

        expect(await createProjectAndGetOverrides('')).toEqual({
          kibana: { docker_image: KIBANA_IMAGE_FROM_OTHER_COMMIT },
        });
      });

      it('falls back to KIBANA_MKI_IMAGE_COMMIT when KIBANA_DOCKER_IMAGE is empty', async () => {
        process.env.KIBANA_DOCKER_IMAGE = '';
        process.env.KIBANA_MKI_IMAGE_COMMIT = COMMIT;

        expect(await createProjectAndGetOverrides()).toEqual({
          kibana: { docker_image: KIBANA_IMAGE_FROM_COMMIT },
        });
      });

      it('sends no overrides when the commit argument is empty and no image is requested', async () => {
        expect(await createProjectAndGetOverrides('')).toBeUndefined();
      });
    });

    describe('quality gate', () => {
      it('overrides both images on a monitoring quality gate run', async () => {
        process.env.KIBANA_MKI_QUALITY_GATE = '1';
        process.env.KIBANA_MKI_QUALITY_GATE_MONITORING = '1';
        process.env.ELASTICSEARCH_DOCKER_IMAGE = ELASTICSEARCH_IMAGE;
        process.env.KIBANA_DOCKER_IMAGE = KIBANA_IMAGE;

        expect(await createProjectAndGetOverrides()).toEqual({
          kibana: { docker_image: KIBANA_IMAGE },
          elasticsearch: { docker_image: ELASTICSEARCH_IMAGE },
        });
        expect(warningSpy).not.toHaveBeenCalled();
      });

      it('sends no overrides on a blocking quality gate run', async () => {
        process.env.KIBANA_MKI_QUALITY_GATE = '1';
        process.env.ELASTICSEARCH_DOCKER_IMAGE = ELASTICSEARCH_IMAGE;
        process.env.KIBANA_DOCKER_IMAGE = KIBANA_IMAGE;
        process.env.KIBANA_MKI_IMAGE_COMMIT = COMMIT;

        expect(await createProjectAndGetOverrides(COMMIT)).toBeUndefined();
      });

      it('warns about the images which are ignored on a blocking quality gate run', async () => {
        process.env.KIBANA_MKI_QUALITY_GATE = '1';
        process.env.ELASTICSEARCH_DOCKER_IMAGE = ELASTICSEARCH_IMAGE;
        process.env.KIBANA_DOCKER_IMAGE = KIBANA_IMAGE;

        await createProjectAndGetOverrides();

        expect(warningSpy).toHaveBeenCalledTimes(2);
        expect(warningSpy).toHaveBeenCalledWith(
          expect.stringContaining(`KIBANA_DOCKER_IMAGE (${KIBANA_IMAGE}) is ignored`)
        );
        expect(warningSpy).toHaveBeenCalledWith(
          expect.stringContaining(`ELASTICSEARCH_DOCKER_IMAGE (${ELASTICSEARCH_IMAGE}) is ignored`)
        );
      });

      it('does not warn on a blocking quality gate run without a requested image', async () => {
        process.env.KIBANA_MKI_QUALITY_GATE = '1';
        process.env.KIBANA_MKI_IMAGE_COMMIT = COMMIT;

        expect(await createProjectAndGetOverrides()).toBeUndefined();
        expect(warningSpy).not.toHaveBeenCalled();
      });

      it.each([
        ['KIBANA_MKI_QUALITY_GATE is not "1"', { KIBANA_MKI_QUALITY_GATE: 'true' }],
        [
          'only KIBANA_MKI_QUALITY_GATE_MONITORING is set',
          { KIBANA_MKI_QUALITY_GATE_MONITORING: '1' },
        ],
      ])('overrides both images when %s', async (_description, flags) => {
        Object.assign(process.env, flags);
        process.env.ELASTICSEARCH_DOCKER_IMAGE = ELASTICSEARCH_IMAGE;
        process.env.KIBANA_MKI_IMAGE_COMMIT = COMMIT;

        expect(await createProjectAndGetOverrides()).toEqual({
          kibana: { docker_image: KIBANA_IMAGE_FROM_COMMIT },
          elasticsearch: { docker_image: ELASTICSEARCH_IMAGE },
        });
      });
    });

    describe.each(['ELASTICSEARCH_DOCKER_IMAGE', 'KIBANA_DOCKER_IMAGE'] as const)(
      '%s validation',
      (envVar) => {
        it.each([
          ['an alias', 'current-dev'],
          ['an image from another registry', 'docker.io/library/elasticsearch:9.0.0'],
          [
            'an image from a registry which only starts like the Elastic one',
            'docker.elastic.co.example.com/elasticsearch-ci/elasticsearch-serverless:git-0123456789ab',
          ],
          [
            'an image from a registry with the Elastic one in its path',
            'registry.example.com/docker.elastic.co/elasticsearch-serverless:git-0123456789ab',
          ],
          [
            'an image from a registry which only resembles the Elastic one',
            'docker-elastic.co/elasticsearch-ci/elasticsearch-serverless:git-0123456789ab',
          ],
          ['an image without a tag', 'docker.elastic.co/elasticsearch-ci/elasticsearch-serverless'],
          ['an image surrounded by whitespace', ` ${ELASTICSEARCH_IMAGE} `],
          ['an image followed by a new line', `${ELASTICSEARCH_IMAGE}\n`],
          ['an image followed by another line', `${ELASTICSEARCH_IMAGE}"\n  injected: true`],
          [
            'an image with a shell variable',
            'docker.elastic.co/elasticsearch-ci/elasticsearch-serverless:$TAG',
          ],
        ])('does not create a project when the value is %s', async (_description, value) => {
          process.env[envVar] = value;

          const project = await handler.createSecurityProject('test-project');

          expect(project).toBeUndefined();
          expect(mockedFetch).not.toHaveBeenCalled();
          expect(errorSpy).toHaveBeenCalledTimes(1);
          expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining(`${envVar} must be`));
        });

        it.each([
          [
            'a commit tag',
            'docker.elastic.co/elasticsearch-ci/elasticsearch-serverless:git-0123456789ab',
          ],
          ['a version tag', 'docker.elastic.co/elasticsearch/elasticsearch:9.1.0-SNAPSHOT'],
          [
            'a nested repository',
            'docker.elastic.co/cloud-ci/team/elasticsearch_serverless:latest',
          ],
        ])('creates a project when the value has %s', async (_description, value) => {
          process.env[envVar] = value;

          const overrides = await createProjectAndGetOverrides();

          expect(overrides).toEqual({
            [envVar === 'KIBANA_DOCKER_IMAGE' ? 'kibana' : 'elasticsearch']: {
              docker_image: value,
            },
          });
        });
      }
    );
  }
);
