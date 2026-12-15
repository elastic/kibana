/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ReplaySubject } from 'rxjs';
import type { Readable } from 'stream';
import { schema } from '@kbn/config-schema';
import type { IKibanaResponse, KibanaRequest, KibanaResponseFactory } from '@kbn/core/server';
import type { WorkflowPageSubmitErrorAttributes } from '@kbn/workflows-pages-plugin/common';
import {
  WORKFLOW_PAGE_API_PATH,
  WORKFLOW_PAGE_FILE_MAX_BYTES,
  WORKFLOW_PAGE_FILE_NAME_HEADER,
  WORKFLOW_PAGE_FILE_TYPE_HEADER,
  WORKFLOW_PAGE_FILES_API_PATH,
  WORKFLOW_PAGE_PATH,
} from '@kbn/workflows-pages-plugin/common';
import { registerPageManagementRoutes } from './page_management_routes';
import { isLicenseValid } from '../../../availability/is_license_valid';
import {
  createPageRateLimits,
  getPageKey,
  limitPageRequest,
} from '../../../pages/page_rate_limits';
import { decodePageLinkId } from '../../../pages/page_secret';
import type { PageRequest, PageResult, PageSubmissionDeps } from '../../../pages/page_submission';
import {
  getPageDefinition,
  getPageShell,
  PAGE_INVALID_INPUT_MESSAGE,
  PAGE_NOT_FOUND_HTML,
  PAGE_NOT_FOUND_MESSAGE,
  PAGE_RATE_LIMITED_HTML,
  PAGE_RATE_LIMITED_MESSAGE,
  pageNotFound,
  submitPage,
  uploadPageFile,
} from '../../../pages/page_submission';
import type { WorkflowsRequestHandlerContext } from '../../../types';
import { EXTERNAL_RESUME_HTML_HEADERS } from '../executions/external_resume_route_helpers';
import type { RouteDependencies } from '../types';

const PAGE_BODY_MAX_BYTES = 64 * 1024;
const PAGE_FIELD_NAME_MAX_LENGTH = 256;

// A link id of the wrong form gets the same 404 as a wrong one, so the schema only bounds it.
const pageParamsSchema = schema.object({
  pageLinkId: schema.string({ minLength: 1, maxLength: 128 }),
});

type PageParams = typeof pageParamsSchema.type;

// The secret in the URL is the credential. Kibana answers a 401 with a login redirect, so the
// routes never ask for a session, ignore one, and answer every miss with the same 404.
const PAGE_SECURITY = {
  authc: {
    enabled: false,
    reason: 'A workflow page is public: the secret in the URL authorizes the request.',
  },
  authz: {
    enabled: false,
    reason: 'A workflow page authorizes by matching the secret hash of the page.',
  },
} as const;

// The visitor's answers and the form definition must not stay in a shared cache.
const JSON_NO_STORE_HEADERS = { 'cache-control': 'no-store' };

// The license and offering gate of the other workflow routes. A page answers it with the same 404.
const isAvailable = async (context: WorkflowsRequestHandlerContext): Promise<boolean> => {
  const [{ isWorkflowsAvailable }, { license }] = await Promise.all([
    context.workflows,
    context.licensing,
  ]);
  return isWorkflowsAvailable && license.isAvailable && license.isActive && isLicenseValid(license);
};

/** Turns a page result into a JSON response. Every miss gets the same 404 body. */
const respondJson = (response: KibanaResponseFactory, result: PageResult): IKibanaResponse => {
  switch (result.status) {
    case 'definition':
      return response.ok({ body: result.definition, headers: JSON_NO_STORE_HEADERS });
    case 'uploaded':
      return response.ok({ body: result.upload, headers: JSON_NO_STORE_HEADERS });
    case 'submitted':
      // The visitor gets no execution id: it names a run they cannot see.
      return response.ok({ body: { submitted: true }, headers: JSON_NO_STORE_HEADERS });
    case 'invalid': {
      const attributes: WorkflowPageSubmitErrorAttributes = { issues: result.issues };
      return response.badRequest({
        body: { message: PAGE_INVALID_INPUT_MESSAGE, attributes },
        headers: JSON_NO_STORE_HEADERS,
      });
    }
    case 'rate_limited':
      return response.customError({
        statusCode: 429,
        body: { message: PAGE_RATE_LIMITED_MESSAGE },
        headers: { ...JSON_NO_STORE_HEADERS, 'retry-after': String(result.retryAfterSeconds) },
      });
    default:
      return response.notFound({
        body: { message: PAGE_NOT_FOUND_MESSAGE },
        headers: JSON_NO_STORE_HEADERS,
      });
  }
};

/** Registers the page routes. Only with `workflowsManagement.pages.enabled`. */
export function registerPageRoutes(routeDeps: RouteDependencies) {
  const { router, httpResources, workflowsService, audit, logger, config, getFileService } =
    routeDeps;
  registerPageManagementRoutes(routeDeps);

  const limits = createPageRateLimits(config.pages);

  const deps: PageSubmissionDeps = {
    arePagesEnabled: () => workflowsService.arePagesEnabled(),
    resolveWorkflowPage: (page, secret) => workflowsService.resolveWorkflowPage(page, secret),
    executeWorkflowAsServiceAccount: async (workflow, context) =>
      (await workflowsService.getWorkflowsExecutionEngine()).executeWorkflowAsServiceAccount(
        workflow,
        context
      ),
    consumeSubmitBudget: (ref) => limits.limiter.consume('submissions', getPageKey(ref)),
    consumeUploadBudget: (ref) => limits.limiter.consume('uploads', getPageKey(ref)),
    getFileService,
  };

  /** Resolves one page request, fails closed, and audits it. */
  const handle = async (
    kind: 'view' | 'load' | 'submit' | 'upload',
    context: WorkflowsRequestHandlerContext,
    request: KibanaRequest<PageParams, unknown, unknown>,
    run: (pageRequest: PageRequest) => Promise<PageResult>
  ): Promise<PageResult> => {
    const { spaceId } = request;
    const link = decodePageLinkId(request.params.pageLinkId);
    // A malformed link id names no page: it never takes an in-flight slot or reaches Elasticsearch.
    // Fails closed: an unexpected error looks like any other miss to the visitor.
    const result = !link
      ? pageNotFound('page_not_found')
      : await limitPageRequest({
          limits,
          page: { spaceId, pageObjectId: link.pageObjectId },
          run: async () =>
            (await isAvailable(context))
              ? run({ spaceId, ...link })
              : pageNotFound('pages_disabled'),
        });
    const { ref } = result;
    const error = result.status === 'not_found' ? result.error : undefined;
    if (error) {
      const page = ref ? `[workflowId=${ref.workflowId}]` : `[space=${spaceId}]`;
      logger.warn(`Workflow page request failed ${page}: ${error}`);
    }
    // One audit event per visit: the form load and the submit. Opening the page URL is audited
    // only when it fails, so a wrong link still shows. The shell itself holds no form data.
    if (kind === 'view' && result.status === 'shell') {
      return result;
    }
    audit.logPageRequest(request, {
      kind,
      ref,
      spaceId,
      outcome: result.outcome,
      reason: result.reason,
      executionId: result.status === 'submitted' ? result.executionId : undefined,
      error,
    });
    return result;
  };

  // The page URL serves the app shell. The secret is checked first, so a wrong URL gets the
  // 404 page at once and never loads the app.
  httpResources.register<PageParams, unknown, unknown, WorkflowsRequestHandlerContext>(
    {
      path: WORKFLOW_PAGE_PATH,
      security: PAGE_SECURITY,
      options: { access: 'public', excludeFromOAS: true },
      validate: { params: pageParamsSchema },
    },
    async (context, request, response) => {
      const result = await handle('view', context, request, (pageRequest) =>
        getPageShell(deps, pageRequest)
      );
      if (result.status === 'shell') {
        // No session is read here, so every visitor gets the anonymous app, also a Kibana user.
        return response.renderAnonymousCoreApp();
      }
      if (result.status === 'rate_limited') {
        return response.custom({
          statusCode: 429,
          bypassErrorFormat: true,
          body: PAGE_RATE_LIMITED_HTML,
          headers: {
            ...EXTERNAL_RESUME_HTML_HEADERS,
            'retry-after': String(result.retryAfterSeconds),
          },
        });
      }
      return response.custom({
        statusCode: 404,
        bypassErrorFormat: true,
        body: PAGE_NOT_FOUND_HTML,
        headers: EXTERNAL_RESUME_HTML_HEADERS,
      });
    }
  );

  router.get(
    {
      path: WORKFLOW_PAGE_API_PATH,
      security: PAGE_SECURITY,
      options: { access: 'internal', excludeFromOAS: true },
      validate: { params: pageParamsSchema },
    },
    async (context, request, response) =>
      respondJson(
        response,
        await handle('load', context, request, (pageRequest) =>
          getPageDefinition(deps, pageRequest)
        )
      )
  );

  router.post(
    {
      path: WORKFLOW_PAGE_API_PATH,
      security: PAGE_SECURITY,
      options: {
        access: 'internal',
        excludeFromOAS: true,
        body: { maxBytes: PAGE_BODY_MAX_BYTES, accepts: ['application/json'] },
      },
      validate: {
        params: pageParamsSchema,
        // The page inputs check each value. This only bounds the field names.
        body: schema.recordOf(
          schema.string({ maxLength: PAGE_FIELD_NAME_MAX_LENGTH }),
          schema.any()
        ),
      },
    },
    async (context, request, response) =>
      respondJson(
        response,
        await handle('submit', context, request, (pageRequest) =>
          submitPage(deps, pageRequest, request.body)
        )
      )
  );

  // The visitor uploads each file when they pick it. The file service enforces the size limit.
  router.post(
    {
      path: WORKFLOW_PAGE_FILES_API_PATH,
      security: PAGE_SECURITY,
      options: {
        access: 'internal',
        excludeFromOAS: true,
        body: {
          output: 'stream',
          parse: false,
          accepts: ['application/octet-stream'],
          maxBytes: WORKFLOW_PAGE_FILE_MAX_BYTES + 1024,
        },
      },
      validate: {
        params: pageParamsSchema,
        body: schema.stream(),
      },
    },
    async (context, request, response) => {
      const abort$ = new ReplaySubject();
      const subscription = request.events.aborted$.subscribe(abort$);
      try {
        return respondJson(
          response,
          await handle('upload', context, request, (pageRequest) =>
            uploadPageFile(deps, pageRequest, {
              name: toFileName(readHeader(request, WORKFLOW_PAGE_FILE_NAME_HEADER)),
              mimeType: toMimeType(readHeader(request, WORKFLOW_PAGE_FILE_TYPE_HEADER)),
              content: request.body as Readable,
              abort$,
            })
          )
        );
      } finally {
        subscription.unsubscribe();
      }
    }
  );
}

const FILE_NAME_MAX_LENGTH = 255;
const MIME_TYPE_PATTERN = /^[\w.+-]+\/[\w.+-]+$/;

const readHeader = (request: KibanaRequest, name: string): string | undefined => {
  const value = request.headers[name];
  return typeof value === 'string' ? value : undefined;
};

/** The file name the visitor sent, without a path, bounded. */
const toFileName = (header: string | undefined): string => {
  let name = 'file';
  try {
    name = header ? decodeURIComponent(header) : name;
  } catch {
    // A malformed header keeps the default name.
  }
  const base = name.split(/[\\/]/).pop()?.trim() ?? '';
  return (base || 'file').slice(0, FILE_NAME_MAX_LENGTH);
};

const toMimeType = (header: string | undefined): string =>
  header && header.length <= 255 && MIME_TYPE_PATTERN.test(header)
    ? header.toLowerCase()
    : 'application/octet-stream';
