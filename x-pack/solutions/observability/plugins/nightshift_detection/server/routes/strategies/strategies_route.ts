/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidv4 } from 'uuid';
import { inject, injectable } from 'inversify';
import type { IKibanaResponse, KibanaRequest, Logger } from '@kbn/core/server';
import type { RouteSecurity } from '@kbn/core-http-server';
import { Logger as CoreLogger } from '@kbn/core-di';
import { Request } from '@kbn/core-di-server';
import { NIGHTSHIFT_API_PRIVILEGES } from '@kbn/nightshift-shared';
import { DETECTION_ENGINE_API_PATH } from '../../../common/constants';
import type { RulesUnavailableReason } from '../../../common/strategies';
import { AccountScope } from '../../lib/engine/account_scope';
import { getErrorMessage } from '../../lib/errors/get_error_message';
import { EngineHealthService } from '../../lib/health/engine_health_service';
import { ManagedRuleReader, type ManagedRule } from '../../lib/rules/managed_rule_reader';
import { DetectionAccountService } from '../../lib/service_account/detection_account';
import { StrategyCatalog } from '../../lib/strategies/strategy_catalog';
import { BaseEngineRoute } from '../base_engine_route';
import { EngineRouteContext } from '../engine_route_context';
import { toStrategiesResponse } from './to_strategies_response';

/**
 * The registered strategies with their rules and health in the current space. A user who can read
 * Nightshift reads it: the rules are read as the space's detection service account, so the user needs
 * no Alerting privilege, and the health as kibana_system.
 */
@injectable()
export class StrategiesRoute extends BaseEngineRoute {
  static method = 'get' as const;
  static path = `${DETECTION_ENGINE_API_PATH}/strategies`;
  static security: RouteSecurity = {
    authz: { requiredPrivileges: [NIGHTSHIFT_API_PRIVILEGES.read] },
  };
  static options = {
    access: 'internal' as const,
    summary: 'List the detection strategies with their rules and health in this space',
    description:
      'Returns every registered strategy with its description, cadence, the alerting rules it owns and its health. In a space that is not set up the strategies are listed with rules null and rules_unavailable_reason not_set_up.',
  };
  static validate = false as const;

  constructor(
    @inject(EngineRouteContext) ctx: EngineRouteContext,
    @inject(Request) request: KibanaRequest,
    @inject(StrategyCatalog) private readonly catalog: StrategyCatalog,
    @inject(EngineHealthService) private readonly health: EngineHealthService,
    @inject(DetectionAccountService) private readonly account: DetectionAccountService,
    @inject(AccountScope) private readonly accountScope: AccountScope,
    @inject(CoreLogger) private readonly logger: Logger
  ) {
    super(ctx, request);
  }

  protected async execute(): Promise<IKibanaResponse> {
    const spaceId = this.getSpaceId();
    const binding = await this.lookUpBinding(spaceId);
    const [health, rules] = await Promise.all([
      // The strategies' health doesn't depend on the binding, so a failed lookup doesn't fail it.
      this.health.getHealth({ spaceId, now: Date.now(), isSetUp: binding === 'bound' }),
      this.readRules({ spaceId, binding }),
    ]);

    return this.ctx.response.ok({
      body: toStrategiesResponse({
        descriptors: this.catalog.list().map(({ descriptor }) => descriptor),
        health: health.strategies,
        rules,
      }),
    });
  }

  /** From the binding, not from the health status, which a paused space would hide. */
  private async lookUpBinding(spaceId: string): Promise<'bound' | 'unbound' | 'failed'> {
    try {
      const accountId = await this.account.getDetectionEngineAccountId({ spaceId });
      return accountId === undefined ? 'unbound' : 'bound';
    } catch (error) {
      this.logger.warn(
        `Could not look up the detection account of space [${spaceId}]: ${getErrorMessage(error)}`
      );
      return 'failed';
    }
  }

  /**
   * The space's managed rules, read as its detection service account, or why they can't be: a
   * failed read still leaves the strategies and their health worth answering with.
   */
  private async readRules({
    spaceId,
    binding,
  }: {
    spaceId: string;
    binding: 'bound' | 'unbound' | 'failed';
  }): Promise<ManagedRule[] | RulesUnavailableReason> {
    if (binding === 'unbound') {
      return 'not_set_up';
    }
    if (binding === 'failed') {
      return 'unavailable';
    }

    try {
      return await this.account.asDetectionEngineAccount({
        request: this.request,
        spaceId,
        fn: (accountRequest) =>
          this.accountScope.run({
            accountRequest,
            spaceId,
            // Nothing here records activity; the scope still wants a run id for its log.
            runId: uuidv4(),
            fn: (scope) => scope.get(ManagedRuleReader).listManaged(),
          }),
      });
    } catch (error) {
      this.logger.warn(
        `Could not read the detection rules of space [${spaceId}]: ${getErrorMessage(error)}`
      );
      return 'unavailable';
    }
  }
}
