/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { EuiFlyout, EuiFlyoutBody, EuiLoadingSpinner, EuiErrorBoundary } from '@elastic/eui';
import useAsync from 'react-use/lib/useAsync';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { i18n } from '@kbn/i18n';
import type { History } from 'history';
import type { ESQLControlVariable } from '@kbn/esql-types';
import type { CreateRuleData, RuleResponse } from '@kbn/alerting-v2-schemas';
import type {
  ComposeDiscoverFlyoutProps,
  RuleBuilderRegistryContract,
} from '@kbn/alerting-v2-rule-form';
import { Context, useService } from '@kbn/core-di-browser';
import { PluginStart } from '@kbn/core-di';
import type { SharePluginStart } from '@kbn/share-plugin/public';
import { untilPluginStartServicesReady, type AlertingV2KibanaServices } from './kibana_services';
import { applyRuleBuilderRegistrations } from './rule_builder_registration';
import {
  RuleCreateOptionsFlyout,
  type RuleCreateOptionsFlyoutProps,
} from './components/rule_create_options/rule_create_options_flyout';
import { RulesApi } from './services/rules_api';
import { useCreateWithAgent } from './hooks/use_create_with_agent';
import { useCreateActionPolicyDisabledReason } from './hooks/use_create_action_policy_disabled_reason';
import { getAlertingV2Locators } from './application/bind_locators_to_host';
import { OBSERVABILITY_ALERTING_HOST } from '../common/locators';

export interface CreateRuleOptionsFlyoutLegacyItem {
  id: string;
  label: string;
  render: (onClose: () => void) => React.ReactElement | null;
  'data-test-subj'?: string;
}

interface PickerOptions {
  initialQuery?: string;
  esqlVariables?: ESQLControlVariable[];
  legacyRuleTypes?: CreateRuleOptionsFlyoutLegacyItem[];
  /**
   * When provided, the flyout reactively tracks the current ES|QL query
   * via `useSyncExternalStore`. Updates propagate into the compose form only
   * while the form has not been edited; after that, use the sandbox to adjust
   * the query.
   */
  subscribe?: (listener: () => void) => () => void;
  getQuery?: () => string | undefined;
  getEsqlVariables?: () => ESQLControlVariable[] | undefined;
}

export type CreateRuleOptionsFlyoutProps = {
  onClose: () => void;
  /** Called after a successful save, before onClose. */
  onCreated?: (rule: RuleResponse) => void;
  /** Scoped history of the host app — used to close the flyout on in-app navigation. */
  history?: History;
} & (
  | (PickerOptions & { initialRule?: never })
  | ({
      /** Skip the picker and open the ES|QL form with these creation defaults. */
      initialRule: NonNullable<ComposeDiscoverFlyoutProps['initialRule']>;
    } & { [K in keyof PickerOptions]?: never })
);

type Step =
  | { type: 'selector' }
  | { type: 'esql' }
  | { type: 'builder'; builderType: string }
  | { type: 'legacy'; id: string };

interface LoadedModules {
  services: AlertingV2KibanaServices;
  ComposeDiscoverFlyout: React.ComponentType<ComposeDiscoverFlyoutProps>;
  ruleBuilderRegistry: RuleBuilderRegistryContract;
}

const ActionPolicyAwareComposeDiscoverFlyout = ({
  services,
  ComposeDiscoverFlyout,
  ...props
}: Omit<ComposeDiscoverFlyoutProps, 'services'> & {
  services: AlertingV2KibanaServices;
  ComposeDiscoverFlyout: React.ComponentType<ComposeDiscoverFlyoutProps>;
}) => {
  const createActionPolicyDisabledReason = useCreateActionPolicyDisabledReason();
  const share = useService(PluginStart('share')) as SharePluginStart;

  const getActionPolicyEditHref = useCallback(
    (actionPolicyId: string) =>
      getAlertingV2Locators(share).actionPolicyLocators.getRedirectUrl({
        page: 'edit',
        actionPolicyId,
        host: OBSERVABILITY_ALERTING_HOST.actionPolicies,
      }),
    [share]
  );
  const actionPolicyAwareServices = useMemo(
    () => ({ ...services, createActionPolicyDisabledReason, getActionPolicyEditHref }),
    [services, createActionPolicyDisabledReason, getActionPolicyEditHref]
  );

  return <ComposeDiscoverFlyout {...props} services={actionPolicyAwareServices} />;
};

/**
 * Wires the "Create with agent" option to the Agent Builder side chat. It renders inside the
 * dependency injection context of the plugin container, which the hook needs and the outer
 * component, mounted outside of the plugin application, does not have.
 */
const RuleCreateOptionsFlyoutWithAgent = ({
  onAgentOpened,
  ...props
}: Omit<RuleCreateOptionsFlyoutProps, 'onCreateWithAgent'> & { onAgentOpened: () => void }) => {
  const createWithAgent = useCreateWithAgent();
  const onCreateWithAgent = useCallback(() => {
    createWithAgent();
    onAgentOpened();
  }, [createWithAgent, onAgentOpened]);

  return <RuleCreateOptionsFlyout {...props} onCreateWithAgent={onCreateWithAgent} />;
};

const noopSubscribe = () => () => {};

interface DiscoverQuerySnapshot {
  query: string | undefined;
  esqlVariables: ESQLControlVariable[] | undefined;
}

const CreateRuleOptionsFlyoutInner = ({
  onClose,
  onCreated,
  initialRule,
  initialQuery,
  esqlVariables: staticEsqlVariables,
  legacyRuleTypes,
  subscribe,
  getQuery,
  getEsqlVariables,
  history,
}: CreateRuleOptionsFlyoutProps) => {
  const [step, setStep] = useState<Step>(initialRule ? { type: 'esql' } : { type: 'selector' });
  const [isSaving, setIsSaving] = useState(false);

  const snapshotRef = useRef<DiscoverQuerySnapshot>({
    query: getQuery?.() ?? initialQuery,
    esqlVariables: getEsqlVariables?.() ?? staticEsqlVariables,
  });

  // getSnapshot reads the current external values directly and memoises the
  // returned object so that referential stability is preserved when nothing
  // has changed — preventing spurious useSyncExternalStore re-renders.
  const getDiscoverQuerySnapshot = useCallback((): DiscoverQuerySnapshot => {
    const query = getQuery?.() ?? initialQuery;
    const esqlVariables = getEsqlVariables?.() ?? staticEsqlVariables;
    const prev = snapshotRef.current;
    if (prev.query === query && prev.esqlVariables === esqlVariables) {
      return prev;
    }
    const next: DiscoverQuerySnapshot = { query, esqlVariables };
    snapshotRef.current = next;
    return next;
  }, [getQuery, getEsqlVariables, initialQuery, staticEsqlVariables]);

  // subscribe only registers the listener — no side-effects, as required by
  // useSyncExternalStore's concurrent-mode contract.
  const wrappedSubscribe = useCallback(
    (listener: () => void) => (subscribe ?? noopSubscribe)(listener),
    [subscribe]
  );

  const { query, esqlVariables } = useSyncExternalStore(wrappedSubscribe, getDiscoverQuerySnapshot);

  const { loading, value } = useAsync(async (): Promise<LoadedModules> => {
    const [services, ruleFormModule, actionPolicyFormModule, ruleBuilderRegistry] =
      await Promise.all([
        untilPluginStartServicesReady(),
        import('@kbn/alerting-v2-rule-form'),
        import('./components/action_policy/form_flyout/create_action_policy_form_flyout'),
        applyRuleBuilderRegistrations(),
      ]);
    return {
      services: {
        ...services,
        createActionPolicyFormFlyout: actionPolicyFormModule.CreateActionPolicyFormFlyout,
      },
      ComposeDiscoverFlyout: ruleFormModule.ComposeDiscoverFlyout,
      ruleBuilderRegistry,
    };
  }, []);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!history) {
      return;
    }

    const initialPathname = history.location.pathname;
    const unlistenHistory = history.listen((location) => {
      if (location.pathname !== initialPathname) {
        onCloseRef.current();
      }
    });

    return () => {
      unlistenHistory();
    };
  }, [history]);

  // Subscribe to currentAppId$ as soon as plugin services are ready — independently
  // of the ComposeDiscoverFlyout module import so the guard fires without delay.
  useEffect(() => {
    let appChangeSub: { unsubscribe: () => void } | undefined;

    untilPluginStartServicesReady().then((services) => {
      let initialAppId: string | undefined;
      appChangeSub = services.application.currentAppId$.subscribe((appId) => {
        if (initialAppId === undefined) {
          initialAppId = appId;
          return;
        }
        if (appId !== initialAppId) {
          onCloseRef.current();
        }
      });
    });

    return () => {
      appChangeSub?.unsubscribe();
    };
  }, []);

  const handleHistoryBack = useCallback(() => {
    setStep({ type: 'selector' });
  }, []);
  const historyKey = useMemo(() => Symbol('discoverCreateAlert'), []);
  const closeRequestRef = useRef<(() => void) | null>(null);
  const isAuthoringStep = step.type === 'esql' || step.type === 'builder';

  const handlePickerClose = useCallback(() => {
    if (isAuthoringStep) {
      closeRequestRef.current?.();
      return;
    }
    onClose();
  }, [isAuthoringStep, onClose]);

  const rulesApi = useMemo(
    () => (value?.services ? new RulesApi(value.services.http) : undefined),
    [value]
  );

  const handleCreateRule = useCallback(
    async (payload: CreateRuleData) => {
      if (!rulesApi || !value?.services) return;
      setIsSaving(true);
      let rule: RuleResponse;
      try {
        rule = await rulesApi.createRule(payload);
      } catch {
        value.services.notifications.toasts.addDanger(
          i18n.translate('xpack.alertingV2.createAlertFlyout.createError', {
            defaultMessage: 'Failed to create rule',
          })
        );
        setIsSaving(false);
        return;
      }
      value.services.notifications.toasts.addSuccess(
        i18n.translate('xpack.alertingV2.createAlertFlyout.createSuccess', {
          defaultMessage: 'Rule "{ruleName}" created successfully',
          values: { ruleName: rule.metadata.name },
        })
      );
      try {
        onCreated?.(rule);
      } finally {
        onClose();
      }
    },
    [rulesApi, value, onCreated, onClose]
  );

  const legacyPanelItems = useMemo(
    () =>
      legacyRuleTypes?.map((item) => ({
        id: item.id,
        label: item.label,
        onClick: () => setStep({ type: 'legacy', id: item.id }),
        'data-test-subj': item['data-test-subj'],
      })),
    [legacyRuleTypes]
  );

  if (loading || !value) {
    return (
      <EuiFlyout
        type="push"
        size="s"
        ownFocus
        onClose={onClose}
        aria-label={i18n.translate('xpack.alertingV2.createAlertFlyout.loadingFlyoutAriaLabel', {
          defaultMessage: 'Create rule',
        })}
        data-test-subj="createAlertFlyoutLoading"
      >
        <EuiFlyoutBody>
          <EuiLoadingSpinner size="l" />
        </EuiFlyoutBody>
      </EuiFlyout>
    );
  }

  const { services, ComposeDiscoverFlyout, ruleBuilderRegistry } = value;

  if (step.type === 'legacy') {
    const legacyItem = legacyRuleTypes?.find((item) => item.id === step.id);
    if (legacyItem) {
      return legacyItem.render(onClose);
    }
  }

  return (
    <Context.Provider value={services.container}>
      {!initialRule && (
        <RuleCreateOptionsFlyoutWithAgent
          historyKey={historyKey}
          retainOnCascade={isAuthoringStep}
          onClose={handlePickerClose}
          onCreateEsqlRule={() => setStep({ type: 'esql' })}
          onAgentOpened={onClose}
          onCreateBuilderRule={(builderType) => setStep({ type: 'builder', builderType })}
          legacyRuleTypes={legacyPanelItems}
        />
      )}
      {isAuthoringStep ? (
        <ActionPolicyAwareComposeDiscoverFlyout
          ComposeDiscoverFlyout={ComposeDiscoverFlyout}
          historyKey={historyKey}
          mode="create"
          onClose={onClose}
          onHistoryBack={initialRule ? onClose : handleHistoryBack}
          closeRequestRef={closeRequestRef}
          stackedOnPicker={!initialRule}
          initialRule={initialRule}
          services={services}
          builderType={step.type === 'builder' ? step.builderType : undefined}
          ruleBuilderRegistry={ruleBuilderRegistry}
          onCreateRule={handleCreateRule}
          isSaving={isSaving}
          initialQuery={query}
          esqlVariables={esqlVariables}
        />
      ) : null}
    </Context.Provider>
  );
};

export const CreateRuleOptionsFlyout = (props: CreateRuleOptionsFlyoutProps) => {
  const queryClient = useMemo(() => new QueryClient(), []);
  return (
    <EuiErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <CreateRuleOptionsFlyoutInner {...props} />
      </QueryClientProvider>
    </EuiErrorBoundary>
  );
};
