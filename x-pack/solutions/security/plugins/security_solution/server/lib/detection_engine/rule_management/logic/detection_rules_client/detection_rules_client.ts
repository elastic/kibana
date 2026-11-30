/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ActionsClient } from '@kbn/actions-plugin/server';
import type { RulesClient } from '@kbn/alerting-plugin/server';
import type { AnalyticsServiceSetup, Logger, SavedObjectsClientContract } from '@kbn/core/server';

import { ProductFeatureKey } from '@kbn/security-solution-features/keys';
import type { ILicense } from '@kbn/licensing-types';
import { SecurityRuleChangeTrackingAction } from '../../../../../../common/detection_engine/rule_management/rule_change_tracking';
import type { DetectionRulesAuthz } from '../../../../../../common/detection_engine/rule_management/authz';
import type { RuleResponse } from '../../../../../../common/api/detection_engine/model/rule_schema';
import { withSecuritySpan } from '../../../../../utils/with_security_span';
import type { MlAuthz } from '../../../../machine_learning/authz';
import type { ProductFeaturesService } from '../../../../product_features_service';
import { createPrebuiltRuleAssetsClient } from '../../../prebuilt_rules/logic/rule_assets/prebuilt_rule_assets_client';
import type { ImportRulesResult } from './methods/import_rules';
import type {
  BulkDeleteRulesArgs,
  BulkDeleteRulesReturn,
  CreateCustomRuleArgs,
  CreatePrebuiltRuleArgs,
  DeleteRuleArgs,
  GetHistoryForRuleArgs,
  IDetectionRulesClient,
  ImportRulesArgs,
  PatchRuleArgs,
  RestoreRuleFromHistoryArgs,
  RevertPrebuiltRuleArgs,
  UpdateRuleArgs,
  UpgradePrebuiltRuleArgs,
  BulkCreatePrebuiltRulesArgs,
} from './detection_rules_client_interface';
import type { RestoreRuleFromHistoryResponse } from '../../../../../../common/api/detection_engine/rule_management';
import { createRule } from './methods/create_rule';
import { bulkCreatePrebuiltRules } from './methods/bulk_create_prebuilt_rules';
import { bulkDeleteRules } from './methods/bulk_delete_rules';
import { deleteRule } from './methods/delete_rule';
import { importRules } from './methods/import_rules';
import { patchRule } from './methods/patch_rule';
import { updateRule } from './methods/update_rule';
import { upgradePrebuiltRule } from './methods/upgrade_prebuilt_rule';
import { revertPrebuiltRule } from './methods/revert_prebuilt_rule';
import { getHistoryForRule } from './methods/get_history_for_rule';
import { restoreRuleFromHistory } from './methods/restore_rule_from_history';
import { RULE_IMPORT_BATCH_SIZE } from '../../api/constants';
import { MINIMUM_RULE_CUSTOMIZATION_LICENSE } from '../../../../../../common/constants';
import {
  sendRuleRestoreTelemetryEvent,
  sendRuleRestoreErrorTelemetryEvent,
} from './restore_telemetry';
import {
  sendRuleLifecycleTelemetryEvent,
  sendRuleInstallTelemetryEvents,
  sendRuleImportTelemetryEvents,
} from './rule_lifecycle_telemetry';
import {
  DETECTION_RULE_REVERT_EVENT,
  DETECTION_RULE_INSTALL_EVENT,
} from '../../../../telemetry/event_based/events';

interface DetectionRulesClientParams {
  actionsClient: ActionsClient;
  rulesClient: RulesClient;
  savedObjectsClient: SavedObjectsClientContract;
  mlAuthz: MlAuthz;
  rulesAuthz: DetectionRulesAuthz;
  productFeaturesService: ProductFeaturesService;
  license: ILicense;
  analytics?: AnalyticsServiceSetup;
  logger?: Logger;
  onRulesChanged?: (ruleIds: string[]) => Promise<void>;
}

export const createDetectionRulesClient = ({
  actionsClient,
  rulesClient,
  mlAuthz,
  rulesAuthz,
  savedObjectsClient,
  productFeaturesService,
  license,
  analytics,
  logger,
  onRulesChanged,
}: DetectionRulesClientParams): IDetectionRulesClient => {
  const prebuiltRuleAssetClient = createPrebuiltRuleAssetsClient(savedObjectsClient);

  return {
    getRuleCustomizationStatus() {
      /**
       * The prebuilt rules customization feature is gated by the license level.
       *
       * The license level is verified against the minimum required level for
       * the feature (Enterprise). However, since Serverless always operates at
       * the Enterprise license level, we must also check if the feature is
       * enabled in the product features. In Serverless, for different tiers,
       * unavailable features are disabled.
       */
      const isRulesCustomizationEnabled =
        license.hasAtLeast(MINIMUM_RULE_CUSTOMIZATION_LICENSE) &&
        productFeaturesService.isEnabled(ProductFeatureKey.prebuiltRuleCustomization);

      return {
        isRulesCustomizationEnabled,
      };
    },
    async createCustomRule(args: CreateCustomRuleArgs): Promise<RuleResponse> {
      return withSecuritySpan('DetectionRulesClient.createCustomRule', async () => {
        const rule = await createRule({
          actionsClient,
          rulesClient,
          rule: {
            ...args.params,
            // For backwards compatibility, we default to true if not provided.
            // The default enabled value is false for prebuilt rules, and true
            // for custom rules.
            enabled: args.params.enabled ?? true,
            immutable: false,
          },
          mlAuthz,
          changeTracking: args.changeTracking,
        });
        await onRulesChanged?.([rule.id]);
        return rule;
      });
    },

    async createPrebuiltRule(args: CreatePrebuiltRuleArgs): Promise<RuleResponse> {
      return withSecuritySpan('DetectionRulesClient.createPrebuiltRule', async () => {
        const rule = await createRule({
          actionsClient,
          rulesClient,
          rule: {
            ...args.params,
            immutable: true,
          },
          mlAuthz,
          changeTracking: {
            action: SecurityRuleChangeTrackingAction.ruleInstall,
            ...args.changeTracking,
          },
        });

        if (analytics) {
          sendRuleLifecycleTelemetryEvent(analytics, DETECTION_RULE_INSTALL_EVENT, rule, logger);
        }

        await onRulesChanged?.([rule.id]);
        return rule;
      });
    },

    async bulkCreatePrebuiltRules(args: BulkCreatePrebuiltRulesArgs) {
      return withSecuritySpan('DetectionRulesClient.bulkCreatePrebuiltRules', async () => {
        const result = await bulkCreatePrebuiltRules({ actionsClient, rulesClient, mlAuthz, args });

        if (analytics) {
          sendRuleInstallTelemetryEvents(
            analytics,
            { rules: args.rules, results: result.results },
            logger
          );
        }

        await onRulesChanged?.(result.results.map(({ id }) => id));
        return result;
      });
    },

    async updateRule({ ruleUpdate, changeTracking }: UpdateRuleArgs): Promise<RuleResponse> {
      return withSecuritySpan('DetectionRulesClient.updateRule', async () => {
        const rule = await updateRule({
          actionsClient,
          rulesClient,
          prebuiltRuleAssetClient,
          mlAuthz,
          rulesAuthz,
          ruleUpdate,
          changeTracking,
        });
        await onRulesChanged?.([rule.id]);
        return rule;
      });
    },

    async patchRule({ rulePatch, changeTracking }: PatchRuleArgs): Promise<RuleResponse> {
      return withSecuritySpan('DetectionRulesClient.patchRule', async () => {
        const rule = await patchRule({
          actionsClient,
          rulesClient,
          prebuiltRuleAssetClient,
          mlAuthz,
          rulesAuthz,
          rulePatch,
          changeTracking,
        });
        await onRulesChanged?.([rule.id]);
        return rule;
      });
    },

    async deleteRule({ ruleId }: DeleteRuleArgs): Promise<void> {
      return withSecuritySpan('DetectionRulesClient.deleteRule', async () => {
        await deleteRule({ rulesClient, ruleId });
        await onRulesChanged?.([ruleId]);
      });
    },

    async bulkDeleteRules({
      rules,
      changeTracking,
    }: BulkDeleteRulesArgs): Promise<BulkDeleteRulesReturn> {
      return withSecuritySpan('DetectionRulesClient.bulkDeleteRules', async () => {
        const result = await bulkDeleteRules({ rulesClient, rules, changeTracking });
        await onRulesChanged?.(result.rules.map(({ id }) => id));
        return result;
      });
    },

    async upgradePrebuiltRule({
      ruleAsset,
      changeTracking,
    }: UpgradePrebuiltRuleArgs): Promise<RuleResponse> {
      return withSecuritySpan('DetectionRulesClient.upgradePrebuiltRule', async () => {
        const rule = await upgradePrebuiltRule({
          actionsClient,
          rulesClient,
          ruleAsset,
          mlAuthz,
          prebuiltRuleAssetClient,
          changeTracking,
        });
        await onRulesChanged?.([rule.id]);
        return rule;
      });
    },

    async revertPrebuiltRule({
      ruleAsset,
      existingRule,
      changeTracking,
    }: RevertPrebuiltRuleArgs): Promise<RuleResponse> {
      return withSecuritySpan('DetectionRulesClient.revertPrebuiltRule', async () => {
        const rule = await revertPrebuiltRule({
          actionsClient,
          rulesClient,
          ruleAsset,
          mlAuthz,
          prebuiltRuleAssetClient,
          existingRule,
          changeTracking,
        });

        if (analytics) {
          sendRuleLifecycleTelemetryEvent(analytics, DETECTION_RULE_REVERT_EVENT, rule, logger);
        }

        await onRulesChanged?.([rule.id]);
        return rule;
      });
    },

    async importRules(args: ImportRulesArgs): Promise<ImportRulesResult> {
      return withSecuritySpan('DetectionRulesClient.importRules', async () => {
        const result = await importRules({
          rules: args.rules,
          options: {
            overwriteRules: args.overwriteRules,
            allowMissingConnectorSecrets: args.allowMissingConnectorSecrets,
            changeTracking: args.changeTracking,
            batchSize: args.batchSize ?? RULE_IMPORT_BATCH_SIZE,
          },
          deps: {
            actionsClient,
            rulesClient,
            savedObjectsClient,
            prebuiltRuleAssetClient,
            mlAuthz,
          },
        });

        if (analytics) {
          sendRuleImportTelemetryEvents(
            analytics,
            result.successes.map(({ telemetry, outcome }) => ({ ...telemetry, outcome })),
            logger
          );
        }

        await onRulesChanged?.(
          result.successes.flatMap(({ outcome, telemetry }) =>
            outcome === 'skipped' ? [] : [telemetry.id]
          )
        );
        return result;
      });
    },

    async getHistoryForRule(args: GetHistoryForRuleArgs) {
      return withSecuritySpan('DetectionRulesClient.getHistoryForRule', async () => {
        return getHistoryForRule({ rulesClient, ...args });
      });
    },

    async restoreRuleFromHistory({
      ruleId,
      changeId,
      currentRuleRevision,
    }: RestoreRuleFromHistoryArgs): Promise<RestoreRuleFromHistoryResponse> {
      return withSecuritySpan('DetectionRulesClient.restoreRuleFromHistory', async () => {
        try {
          const { restoredRevisionTimestamp, ...response } = await restoreRuleFromHistory({
            actionsClient,
            rulesClient,
            prebuiltRuleAssetClient,
            mlAuthz,
            rulesAuthz,
            ruleId,
            changeId,
            currentRuleRevision,
          });

          if (analytics) {
            sendRuleRestoreTelemetryEvent(
              analytics,
              { rule: response.rule, restoredRevisionTimestamp },
              logger
            );
          }

          await onRulesChanged?.([response.rule.id]);
          return response;
        } catch (err) {
          if (analytics) {
            const status =
              (err as { statusCode?: number }).statusCode === 409 ? 'conflict' : 'error';

            sendRuleRestoreErrorTelemetryEvent(
              analytics,
              { ruleId, changeId, status, errorMessage: (err as Error).message },
              logger
            );
          }

          throw err;
        }
      });
    },
  };
};
