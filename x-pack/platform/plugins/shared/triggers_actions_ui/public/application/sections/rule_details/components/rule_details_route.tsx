/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import React, { useState, useEffect, useCallback } from 'react';
import type { RouteComponentProps } from 'react-router-dom';
import type { ToastsApi } from '@kbn/core/public';
import { EuiSpacer } from '@elastic/eui';
import {
  STACK_MANAGEMENT_RULES_HOST,
  getRulesAppDetailsRoute,
  type LocatorHost,
} from '@kbn/rule-data-utils';
import { ProjectRoutingAccess, useRouteBasedCpsPickerAccess } from '@kbn/cps-utils';
import type { RuleType, ActionType, ResolvedRule } from '../../../../types';
import { RuleDetailsWithApi as RuleDetails } from './rule_details';
import { throwIfAbsent, throwIfIsntContained } from '../../../lib/value_validators';
import type { ComponentOpts as RuleApis } from '../../common/components/with_bulk_rule_api_operations';
import { withBulkRuleOperations } from '../../common/components/with_bulk_rule_api_operations';
import type { ComponentOpts as ActionApis } from '../../common/components/with_actions_api_operations';
import { withActionOperations } from '../../common/components/with_actions_api_operations';
import { useKibana } from '../../../../common/lib/kibana';
import { CenterJustifiedSpinner } from '../../../components/center_justified_spinner';
import { getRulesBreadcrumbWithHref } from '../../../lib/breadcrumb';
import { RuleDetailsLoadError, getErrorStatusCode } from './rule_details_load_error';

type RuleDetailsRouteProps = RouteComponentProps<{
  ruleId: string;
}> &
  Pick<ActionApis, 'loadActionTypes'> &
  Pick<RuleApis, 'loadRuleTypes' | 'resolveRule'>;

export const RuleDetailsRoute: React.FunctionComponent<RuleDetailsRouteProps> = ({
  match: {
    params: { ruleId },
  },
  loadRuleTypes,
  loadActionTypes,
  resolveRule,
}) => {
  const {
    http,
    application,
    cps,
    notifications: { toasts },
    spaces: spacesApi,
    setBreadcrumbs,
    host,
  } = useKibana().services;

  // sets a baseline breadcrumb regardless of the outcome of loading the rule
  useEffect(() => {
    setBreadcrumbs([getRulesBreadcrumbWithHref()]);
  }, [setBreadcrumbs]);

  const [rule, setRule] = useState<ResolvedRule | null>(null);
  const [ruleType, setRuleType] = useState<RuleType | null>(null);
  const [actionTypes, setActionTypes] = useState<ActionType[] | null>(null);
  const [loadError, setLoadError] = useState<Error | null>(null);
  const [refreshToken, setRefreshToken] = useState<{
    resolve: () => void;
    reject: () => void;
  }>();
  const requestRefresh = useCallback(
    () =>
      new Promise<void>((resolve, reject) => {
        setRefreshToken({
          resolve,
          reject,
        });
      }),
    [setRefreshToken]
  );

  useEffect(() => {
    const loadData = async () => {
      await getRuleData(
        ruleId,
        loadRuleTypes,
        resolveRule,
        loadActionTypes,
        setRule,
        setRuleType,
        setActionTypes,
        toasts,
        setLoadError
      );

      refreshToken?.resolve();
    };

    loadData();
  }, [ruleId, http, loadActionTypes, loadRuleTypes, resolveRule, toasts, refreshToken]);

  useRouteBasedCpsPickerAccess(ProjectRoutingAccess.READONLY, { application, cps });

  useEffect(() => {
    if (rule) {
      const outcome = (rule as ResolvedRule).outcome;
      if (spacesApi && outcome === 'aliasMatch') {
        // This rule has been resolved from a legacy URL - redirect the user to the new URL and display a toast.
        const path = getLegacyRuleDetailsPath(rule.id, host);
        spacesApi.ui.redirectLegacyUrl({
          path,
          aliasPurpose: (rule as ResolvedRule).alias_purpose,
          objectNoun: i18n.translate(
            'xpack.triggersActionsUI.sections.ruleDetails.redirectObjectNoun',
            { defaultMessage: 'rule' }
          ),
        });
      }
    }
  }, [rule, spacesApi, host]);

  const getLegacyUrlConflictCallout = () => {
    const outcome = (rule as ResolvedRule).outcome;
    if (spacesApi && outcome === 'conflict') {
      const aliasTargetId = (rule as ResolvedRule).alias_target_id!; // This is always defined if outcome === 'conflict'
      // We have resolved to one rule, but there is another one with a legacy URL associated with this page. Display a
      // callout with a warning for the user, and provide a way for them to navigate to the other rule.
      const otherRulePath = getLegacyRuleDetailsPath(aliasTargetId, host);
      return (
        <>
          <EuiSpacer />
          {spacesApi.ui.components.getLegacyUrlConflict({
            objectNoun: i18n.translate(
              'xpack.triggersActionsUI.sections.ruleDetails.redirectObjectNoun',
              {
                defaultMessage: 'rule',
              }
            ),
            currentObjectId: rule?.id!,
            otherObjectId: aliasTargetId,
            otherObjectPath: otherRulePath,
          })}
        </>
      );
    }
    return null;
  };

  if (rule && ruleType && actionTypes) {
    return (
      <>
        {getLegacyUrlConflictCallout()}
        <RuleDetails
          rule={rule}
          ruleType={ruleType}
          actionTypes={actionTypes}
          requestRefresh={requestRefresh}
          refreshToken={refreshToken}
        />
      </>
    );
  }

  if (loadError) {
    return <RuleDetailsLoadError error={loadError} />;
  }

  return <CenterJustifiedSpinner />;
};

/** In-app path for `navigateToApp` — not a full `createHref` URL. */
const getLegacyRuleDetailsPath = (ruleId: string, host?: LocatorHost): string =>
  `${(host ?? STACK_MANAGEMENT_RULES_HOST).pathPrefix}${getRulesAppDetailsRoute(ruleId)}`;

export async function getRuleData(
  ruleId: string,
  loadRuleTypes: RuleApis['loadRuleTypes'],
  resolveRule: RuleApis['resolveRule'],
  loadActionTypes: ActionApis['loadActionTypes'],
  setRule: React.Dispatch<React.SetStateAction<ResolvedRule | null>>,
  setRuleType: React.Dispatch<React.SetStateAction<RuleType | null>>,
  setActionTypes: React.Dispatch<React.SetStateAction<ActionType[] | null>>,
  toasts: Pick<ToastsApi, 'addDanger'>,
  setLoadError?: React.Dispatch<React.SetStateAction<Error | null>>
) {
  try {
    const loadedRule: ResolvedRule = await resolveRule(ruleId);
    setRule(loadedRule);

    const [loadedRuleType, loadedActionTypes] = await Promise.all([
      loadRuleTypes()
        .then((types) => types.find((type) => type.id === loadedRule.ruleTypeId))
        .then(throwIfAbsent(`Invalid Rule Type: ${loadedRule.ruleTypeId}`)),
      loadActionTypes().then(
        throwIfIsntContained(
          new Set(loadedRule.actions.map((action) => action.actionTypeId)),
          (requiredActionType: string) => `Invalid Connector Type: ${requiredActionType}`,
          (action: ActionType) => action.id
        )
      ),
    ]);

    setRuleType(loadedRuleType);
    setActionTypes(loadedActionTypes);
    setLoadError?.(null);
  } catch (e) {
    setLoadError?.(e);
    // Permission and not found errors are explained by the page prompt, no need for a toast
    const statusCode = getErrorStatusCode(e);
    if (statusCode === 403 || statusCode === 404) {
      return;
    }
    toasts.addDanger({
      title: i18n.translate(
        'xpack.triggersActionsUI.sections.ruleDetails.unableToLoadRuleMessage',
        {
          defaultMessage: 'Unable to load rule: {message}',
          values: {
            message: e.message,
          },
        }
      ),
    });
  }
}

const RuleDetailsRouteWithApi = withActionOperations(withBulkRuleOperations(RuleDetailsRoute));
// eslint-disable-next-line import/no-default-export
export { RuleDetailsRouteWithApi as default };
