/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { BulkOperationError } from '@kbn/alerting-plugin/server';
import type { BulkDeleteActionSkipResult } from '@kbn/alerting-plugin/common';
import type { SecurityRuleChangeTracking } from '../../../../../../common/detection_engine/rule_management/rule_change_tracking';
import type {
  RuleCreateProps,
  RuleUpdateProps,
  RuleObjectId,
  RuleResponse,
  RuleToImport,
} from '../../../../../../common/api/detection_engine';
import type {
  RuleChangesHistoryResponse,
  RestoreRuleFromHistoryResponse,
  UnresolvedRulePatchProps,
} from '../../../../../../common/api/detection_engine/rule_management';
import type { PrebuiltRuleAsset } from '../../../prebuilt_rules';
import type { PrebuiltRulesCustomizationStatus } from '../../../../../../common/detection_engine/prebuilt_rules/prebuilt_rule_customization_status';
import type { RuleAlertType } from '../../../rule_schema';
import type {
  ImportRuleSuccess,
  ImportRulesResult,
  ImportRuleError,
} from './methods/import_rules/types';

export type { ImportRuleSuccess, ImportRulesResult, ImportRuleError };

export interface IDetectionRulesClient {
  getRuleCustomizationStatus: () => PrebuiltRulesCustomizationStatus;
  /**
   * Sends one rules changed event for an action. Methods that save one rule, or delete rules in
   * bulk, send it themselves. Callers that save rules in a loop of calls (prebuilt rules install,
   * upgrade and revert, rule import) call it once at the end.
   */
  notifyRulesChanged: (ruleIds: readonly string[] | 'all') => void;
  createCustomRule: (args: CreateCustomRuleArgs) => Promise<RuleResponse>;
  createPrebuiltRule: (args: CreatePrebuiltRuleArgs) => Promise<RuleResponse>;
  bulkCreatePrebuiltRules: (
    args: BulkCreatePrebuiltRulesArgs
  ) => Promise<BulkCreatePrebuiltRulesResult>;
  updateRule: (args: UpdateRuleArgs) => Promise<RuleResponse>;
  patchRule: (args: PatchRuleArgs) => Promise<RuleResponse>;
  deleteRule: (args: DeleteRuleArgs) => Promise<void>;
  bulkDeleteRules: (args: BulkDeleteRulesArgs) => Promise<BulkDeleteRulesReturn>;
  upgradePrebuiltRule: (args: UpgradePrebuiltRuleArgs) => Promise<RuleResponse>;
  revertPrebuiltRule: (args: RevertPrebuiltRuleArgs) => Promise<RuleResponse>;
  importRules: (args: ImportRulesArgs) => Promise<ImportRulesResult>;
  getHistoryForRule: (args: GetHistoryForRuleArgs) => Promise<RuleChangesHistoryResponse>;
  restoreRuleFromHistory: (
    args: RestoreRuleFromHistoryArgs
  ) => Promise<RestoreRuleFromHistoryResponse>;
}

export interface CreateCustomRuleArgs {
  params: RuleCreateProps;
  changeTracking?: SecurityRuleChangeTracking;
}

export interface CreatePrebuiltRuleArgs {
  params: RuleCreateProps;
  changeTracking?: SecurityRuleChangeTracking<never>;
}

export interface UpdateRuleArgs {
  ruleUpdate: RuleUpdateProps;
  changeTracking?: SecurityRuleChangeTracking;
}

export interface PatchRuleArgs {
  /**
   * Type-specific fields of the patch are validated against the existing rule's type in
   * `patchTypeSpecificParams`, so only the type-independent props are typed here.
   */
  rulePatch: UnresolvedRulePatchProps;
  changeTracking?: SecurityRuleChangeTracking;
}

export interface DeleteRuleArgs {
  ruleId: RuleObjectId;
}

export interface BulkDeleteRulesArgs {
  rules: RuleAlertType[];
  changeTracking?: SecurityRuleChangeTracking<never>;
}

export interface BulkDeleteRulesReturn {
  rules: RuleAlertType[];
  errors: BulkOperationError[];
  skipped: BulkDeleteActionSkipResult[];
}

export interface UpgradePrebuiltRuleArgs {
  ruleAsset: PrebuiltRuleAsset;
  changeTracking?: SecurityRuleChangeTracking<never>;
}

export interface RevertPrebuiltRuleArgs {
  ruleAsset: PrebuiltRuleAsset;
  existingRule: RuleResponse;
  changeTracking?: SecurityRuleChangeTracking<never>;
}

export interface ImportRulesArgs {
  rules: RuleToImport[];
  overwriteRules: boolean;
  allowMissingConnectorSecrets?: boolean;
  changeTracking?: SecurityRuleChangeTracking;
  batchSize?: number;
}

export interface GetHistoryForRuleArgs {
  ruleId: RuleObjectId;
  page?: number;
  perPage?: number;
}

export interface RestoreRuleFromHistoryArgs {
  ruleId: RuleObjectId;
  changeId: string;
  /**
   * Current rule's revision for concurrency control.
   * It has to be omitted for restoring a deleted rule.
   */
  currentRuleRevision?: number;
}

export interface BulkCreatePrebuiltRulesArgs {
  rules: PrebuiltRuleAsset[];
  changeTracking: SecurityRuleChangeTracking;
}

export interface BulkCreatePrebuiltRulesResult {
  results: BulkCreatePrebuiltRulesResultItem[];
  errors: Array<{ item: PrebuiltRuleAsset; error: Error }>;
}

export interface BulkCreatePrebuiltRulesResultItem {
  id: string;
  rule_id: string;
  version: number;
}
