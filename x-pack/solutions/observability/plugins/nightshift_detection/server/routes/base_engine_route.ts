/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { injectable } from 'inversify';
import type { IKibanaResponse, KibanaRequest } from '@kbn/core/server';
import type { HttpResponsePayload } from '@kbn/core-http-server';
import type { RouteHandler } from '@kbn/core-di-server';
import { NIGHTSHIFT_UNSUPPORTED_SPACE_MESSAGE } from '@kbn/nightshift-shared';
import { EngineHttpError } from '../lib/errors/engine_http_error';
import { getStatusCode } from '../lib/errors/get_status_code';
import { getDetectionUnavailableMessage } from '../lib/error_messages';
import type { DetectionAccountService } from '../lib/service_account/detection_account';
import type { EngineRouteContext } from './engine_route_context';

/**
 * Shared edge of the engine's routes: a 404 when Nightshift is not available, a 400 for a write in
 * a space Nightshift does not run in, and failures turned into responses. A failure that carries an HTTP status (engine errors, Boom errors from Core and
 * other plugins, Elasticsearch errors) keeps its status and message, so a caller sees the cause.
 * Anything else is rethrown for Core to answer with a 500.
 */
@injectable()
export abstract class BaseEngineRoute<TBody = unknown> implements RouteHandler {
  constructor(
    protected readonly ctx: EngineRouteContext,
    protected readonly request: KibanaRequest<unknown, unknown, TBody>
  ) {}

  /** The route's work. Runs only when the engine is available. */
  protected abstract execute(): Promise<IKibanaResponse>;

  /** Runs the route and turns its failures into responses. */
  public async handle(): Promise<IKibanaResponse> {
    try {
      if (!(await this.ctx.availability.isAvailable())) {
        throw new EngineHttpError(getDetectionUnavailableMessage(), 404);
      }

      if (this.isSpaceGated() && !(await this.ctx.isSupportedSpace(this.getSpaceId()))) {
        throw new EngineHttpError(NIGHTSHIFT_UNSUPPORTED_SPACE_MESSAGE, 400);
      }

      return await this.execute();
    } catch (error) {
      const statusCode = getStatusCode(error);

      if (error instanceof Error && statusCode !== undefined && statusCode >= 400) {
        return this.ctx.response.customError({ statusCode, body: { message: error.message } });
      }

      throw error;
    }
  }

  /**
   * Whether the route is refused outside the spaces Nightshift runs in. Writes are, reads are not,
   * like the routes of the other Nightshift plugins. A route that only reads overrides this.
   */
  protected isSpaceGated(): boolean {
    return this.request.route.method !== 'get';
  }

  /** The space the request is made in. */
  protected getSpaceId(): string {
    return this.ctx.getSpaceId(this.request);
  }

  /**
   * Runs `fn` as the space's detection service account and answers with what it returns. Another
   * account's workflow is refused, while a user's call is swapped for the account. `abortSignal`
   * fires when the caller goes away, so a cancelled workflow does not leave the work running.
   */
  protected async runAsAccount<T extends HttpResponsePayload>({
    account,
    fn,
  }: {
    account: Pick<
      DetectionAccountService,
      'assertServiceAccountActsForSpace' | 'asDetectionEngineAccount'
    >;
    fn: (params: {
      accountRequest: KibanaRequest;
      accountId: string;
      spaceId: string;
      abortSignal: AbortSignal;
    }) => Promise<T>;
  }): Promise<IKibanaResponse> {
    const spaceId = this.getSpaceId();
    await account.assertServiceAccountActsForSpace({ request: this.request, spaceId });

    const controller = new AbortController();
    const subscription = this.request.events.aborted$.subscribe(() =>
      controller.abort('the request was aborted')
    );

    try {
      const result = await account.asDetectionEngineAccount({
        request: this.request,
        spaceId,
        fn: (accountRequest, accountId) =>
          fn({ accountRequest, accountId, spaceId, abortSignal: controller.signal }),
      });

      return this.ctx.response.ok({ body: result });
    } finally {
      subscription.unsubscribe();
    }
  }
}
