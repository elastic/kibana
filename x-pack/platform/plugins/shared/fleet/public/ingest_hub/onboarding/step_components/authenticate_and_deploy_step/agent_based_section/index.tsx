/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EuiLoadingSpinner, EuiPanel, EuiSpacer, EuiText } from '@elastic/eui';
import { useLocation } from 'react-router-dom';
import { KbnDangerCallout, KbnWarningCallout } from '@kbn/ui-callout';

import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import {
  LazyAgentEnrollmentFlyout,
  LazyAwsStaticKeysForm,
  LazyAwsTemporaryKeysForm,
} from '../../../../lazy_fleet_components';
import { useGetAgentPoliciesQuery } from '../../../../../hooks/use_request/agent_policy';
import { agentPolicyFormValidation } from '../../../../../applications/fleet/sections/agent_policy/components/agent_policy_validation';
import type {
  AgentPolicy,
  NewAgentPolicy,
} from '../../../../../../common/types/models/agent_policy';
import type { AwsStaticKeyCredentials } from '../../../../../components/cloud_connector/aws_connect_setup/aws_static_keys_form';
import type { AwsTemporaryKeyCredentials } from '../../../../../components/cloud_connector/aws_connect_setup/aws_temporary_keys_form';
import { LEGACY_AGENT_POLICY_SAVED_OBJECT_TYPE } from '../../../../../../common/constants/agent_policy';
import type { AgentCredentialVars } from '../package_inputs';
import { fetchPackagePolicySecretRefs, useExistingSecretRefs } from '../secret_refs';

import { useOnboardingFlow } from '../../../onboarding_flow_context';
import { DeploymentModeAccordion } from '../section_accordion';
import { buildAgentPolicyName } from '../agent_based_deploy/agent_policy_name';

import { CredentialMethodSelector } from './credential_method_selector';
import type { AgentCredentialMethod } from './credential_method_selector';
import { SharedCredentialsForm } from './shared_credentials_form';
import { AssumeRoleForm } from './assume_role_form';
import { AgentPolicyPanel } from './agent_policy_panel';

const STATIC_KEY_FIELDS = ['access_key_id', 'secret_access_key'] as const;
const TEMPORARY_KEY_FIELDS = ['access_key_id', 'secret_access_key', 'session_token'] as const;

// ── Props ─────────────────────────────────────────────────────────────────────

interface AgentBasedSectionProps {
  serviceCount: number;
  onDeploy: (instanceIds?: string[]) => void;
  /** Called whenever the credential form values change — keeps secrets in memory, never persisted. */
  onCredentialsChange?: (creds: AgentCredentialVars | undefined) => void;
  /** Called whenever the section's Next-readiness changes, so the parent can gate the Next button. */
  onNextReadyChange?: (ready: boolean) => void;
  isDeploying: boolean;
  isDone: boolean;
  hasFailed: boolean;
  failedInstances: string[];
  /** Per-instance error message from the last deploy attempt, keyed by instanceId. */
  deployErrors?: Record<string, string>;
  /**
   * Deployed package policy whose stored secrets the key forms offer to keep. Undefined when none
   * survives a pending cleanup, in which case the keys must be entered again.
   */
  secretSourcePolicyId?: string;
  /**
   * Called with true while the user has replaced a stored key, so the parent treats the
   * deployment as changed and Next redeploys instead of skipping the update.
   */
  onStoredCredentialsReplacedChange?: (replaced: boolean) => void;
  /** When false, AWS credential entry is skipped — use for packages that declare no credential vars. Defaults to true. */
  requiresCredentials?: boolean;
}

export function AgentBasedSection({
  serviceCount,
  onDeploy,
  onCredentialsChange,
  onNextReadyChange,
  isDeploying,
  isDone,
  hasFailed,
  failedInstances,
  deployErrors,
  secretSourcePolicyId,
  onStoredCredentialsReplacedChange,
  requiresCredentials = true,
}: AgentBasedSectionProps) {
  const location = useLocation();
  // True when the wizard was opened via ?deploymentId=<id> (resume / edit mode).
  const isEditMode = new URLSearchParams(location.search).has('deploymentId');

  const { agentBasedDeployment, setAgentBasedDeployment } = useOnboardingFlow();
  const {
    agentHostsMode,
    agentPolicyId,
    selectedAgentPolicyIds,
    agentCredentialMethod: persistedCredentialMethod,
    sharedCredentialFile: persistedSharedCredentialFile,
    credentialProfileName: persistedCredentialProfileName,
    roleArn: persistedRoleArn,
    agentPolicyName: persistedAgentPolicyName,
    withSysMonitoring: persistedWithSysMonitoring,
  } = agentBasedDeployment;

  // ── Credential method ──────────────────────────────────────────────────────
  const credentialMethod = persistedCredentialMethod;

  // Keys are never persisted, but the deployed package policies still hold them as secrets: the
  // forms offer to keep them instead of asking again (resume, or Back then forward).
  const isKeysMethod = credentialMethod === 'static_keys' || credentialMethod === 'temporary_keys';
  const { existingSecretRefs, isLoading: isStoredSecretsLoading } = useExistingSecretRefs(
    // Only the key methods have secrets to keep.
    isKeysMethod ? secretSourcePolicyId : undefined,
    fetchPackagePolicySecretRefs
  );
  const storedStaticFields = useMemo(
    () => STATIC_KEY_FIELDS.filter((field) => isKeysMethod && existingSecretRefs.has(field)),
    [isKeysMethod, existingSecretRefs]
  );
  const storedTemporaryFields = useMemo(
    () => TEMPORARY_KEY_FIELDS.filter((field) => isKeysMethod && existingSecretRefs.has(field)),
    [isKeysMethod, existingSecretRefs]
  );
  // Any stored field means typing replaces something and the parent must redeploy; the re-enter
  // callout goes away only when every field of the selected method is stored.
  const storedFields =
    credentialMethod === 'temporary_keys' ? storedTemporaryFields : storedStaticFields;
  const requiredFieldCount =
    credentialMethod === 'temporary_keys' ? TEMPORARY_KEY_FIELDS.length : STATIC_KEY_FIELDS.length;
  const hasStoredSecrets = storedFields.length > 0;
  const hasAllStoredSecrets = storedFields.length === requiredFieldCount;
  // Typing into a stored field replaces it; the parent must then redeploy.
  const notifyStoredCredentialsReplaced = (
    creds: { access_key_id: string; secret_access_key: string; session_token?: string } | undefined
  ) => {
    if (!hasStoredSecrets) return;
    onStoredCredentialsReplacedChange?.(
      Boolean(creds?.access_key_id || creds?.secret_access_key || creds?.session_token)
    );
  };
  const [isCredentialReady, setIsCredentialReady] = useState(() => {
    if (!requiresCredentials) return true;
    // For methods backed by persisted text fields, initialize ready from stored values.
    if (persistedCredentialMethod === 'shared_credentials') {
      return !!(persistedSharedCredentialFile || persistedCredentialProfileName);
    }
    if (persistedCredentialMethod === 'assume_role') {
      return !!persistedRoleArn;
    }
    return false;
  });

  // Sync isCredentialReady when requiresCredentials flips (e.g. a secondary manifest loads after
  // mount and changes the service's credential requirements). useState initializer only runs once.
  const requiresCredentialsPrev = useRef(requiresCredentials);
  useEffect(() => {
    if (requiresCredentials === requiresCredentialsPrev.current) return;
    requiresCredentialsPrev.current = requiresCredentials;
    if (!requiresCredentials) {
      setIsCredentialReady(true);
      return;
    }
    if (persistedCredentialMethod === 'shared_credentials') {
      setIsCredentialReady(!!(persistedSharedCredentialFile || persistedCredentialProfileName));
    } else if (persistedCredentialMethod === 'assume_role') {
      setIsCredentialReady(!!persistedRoleArn);
    } else {
      setIsCredentialReady(false);
    }
  }, [
    requiresCredentials,
    persistedCredentialMethod,
    persistedSharedCredentialFile,
    persistedCredentialProfileName,
    persistedRoleArn,
  ]);

  // In-memory secrets — never persisted.
  const [staticKeyCreds, setStaticKeyCreds] = useState<AwsStaticKeyCredentials | undefined>(
    undefined
  );
  const [temporaryKeyCreds, setTemporaryKeyCreds] = useState<
    AwsTemporaryKeyCredentials | undefined
  >(undefined);

  // Notify the parent whenever credentials change so the deploy function can read them.
  const notifyCredentialChange = useCallback(
    (
      method: AgentCredentialMethod,
      overrides?: {
        staticCreds?: AwsStaticKeyCredentials | undefined;
        tempCreds?: AwsTemporaryKeyCredentials | undefined;
        sharedFile?: string;
        profileName?: string;
        arn?: string;
      }
    ) => {
      if (!onCredentialsChange) return;
      const resolvedStatic =
        overrides?.staticCreds !== undefined ? overrides.staticCreds : staticKeyCreds;
      const resolvedTemp =
        overrides?.tempCreds !== undefined ? overrides.tempCreds : temporaryKeyCreds;
      const resolvedSharedFile =
        overrides?.sharedFile !== undefined ? overrides.sharedFile : persistedSharedCredentialFile;
      const resolvedProfileName =
        overrides?.profileName !== undefined
          ? overrides.profileName
          : persistedCredentialProfileName;
      const resolvedArn = overrides?.arn !== undefined ? overrides.arn : persistedRoleArn;

      if (method === 'static_keys' && resolvedStatic) {
        onCredentialsChange({ method, ...resolvedStatic });
      } else if (method === 'temporary_keys' && resolvedTemp) {
        onCredentialsChange({ method, ...resolvedTemp });
      } else if (method === 'shared_credentials') {
        onCredentialsChange({
          method,
          shared_credential_file: resolvedSharedFile,
          credential_profile_name: resolvedProfileName,
        });
      } else if (method === 'assume_role') {
        onCredentialsChange({ method, role_arn: resolvedArn });
      } else {
        onCredentialsChange(undefined);
      }
    },
    [
      onCredentialsChange,
      staticKeyCreds,
      temporaryKeyCreds,
      persistedSharedCredentialFile,
      persistedCredentialProfileName,
      persistedRoleArn,
    ]
  );

  // On mount, seed the deploy ref for persisted text-field methods so a Back/Next round-trip
  // doesn't silently deploy with undefined credentials.
  useEffect(() => {
    if (credentialMethod === 'shared_credentials' || credentialMethod === 'assume_role') {
      notifyCredentialChange(credentialMethod);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // intentionally run once on mount only

  const handleCredentialMethodChange = (method: AgentCredentialMethod) => {
    setAgentBasedDeployment({ agentCredentialMethod: method });
    // For text-field methods, recompute readiness from retained persisted values so switching
    // back to a previously populated assume_role/shared_credentials method doesn't leave Next
    // permanently disabled until the user manually edits an already-valid field.
    if (method === 'assume_role') {
      setIsCredentialReady(!!persistedRoleArn);
    } else if (method === 'shared_credentials') {
      setIsCredentialReady(!!(persistedSharedCredentialFile || persistedCredentialProfileName));
    } else {
      setIsCredentialReady(false);
    }
    // Reset in-memory secrets on method switch (safety: don't carry static keys into temporary slot).
    setStaticKeyCreds(undefined);
    setTemporaryKeyCreds(undefined);
    // Notify with the new method so the deploy ref is cleared.
    notifyCredentialChange(method, { staticCreds: undefined, tempCreds: undefined });
  };

  // ── New-policy mode: policy form state ───────────────────────────────────
  const isPolicyCreated = !!agentPolicyId;
  // Mirrors the hydration rule in onboarding_app.tsx. A session that only tried managed integration
  // also has ?deploymentId= but no agent policy to protect, so "new" must stay selectable there.
  const hasAgentPolicies = isPolicyCreated || selectedAgentPolicyIds.length > 0;

  // Once a new policy is created, switch to 'existing' mode with the created policy selected.
  // This keeps the credential section visible and shows the policy in a consistent locked state,
  // whether the user goes Back after a fresh deploy or returns in edit mode.
  useEffect(() => {
    if (isPolicyCreated && agentHostsMode === 'new' && agentPolicyId) {
      setAgentBasedDeployment({
        agentHostsMode: 'existing',
        selectedAgentPolicyIds: [agentPolicyId],
      });
    }
  }, [isPolicyCreated, agentHostsMode, agentPolicyId, setAgentBasedDeployment]);

  const [newAgentPolicy, setNewAgentPolicy] = useState<Partial<NewAgentPolicy>>({
    name: persistedAgentPolicyName ?? '',
    namespace: 'default',
  });
  const [withSysMonitoring, setWithSysMonitoring] = useState<boolean>(
    persistedWithSysMonitoring ?? true // default ON per Nima
  );
  const [isPolicyNameLoading, setIsPolicyNameLoading] = useState(!persistedAgentPolicyName);

  // Seed the name async on mount when no persisted name exists, or when the persisted name
  // is stale (policy was created in a previous session but agentPolicyId was cleared).
  useEffect(() => {
    if (persistedAgentPolicyName && agentPolicyId) return;
    let cancelled = false;
    buildAgentPolicyName().then((name) => {
      if (!cancelled) {
        setNewAgentPolicy((prev: Partial<NewAgentPolicy>) => ({ ...prev, name }));
        setIsPolicyNameLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // intentionally run once on mount

  const validation = agentPolicyFormValidation(newAgentPolicy);
  const isPolicyFormValid = Object.keys(validation).length === 0;

  // ── Next-button readiness ─────────────────────────────────────────────────
  // Tells the parent step whether its Next button should be enabled.
  // All three branches require isCredentialReady:
  // - isPolicyCreated: flyout created the policy; agentCredentialsRef resets to undefined on every
  //   mount, so navigating to step 4 and back clears in-memory secrets. An incremental deploy
  //   (add service after first success) must re-enter credentials.
  // - agentHostsMode === 'existing': user selected an existing policy; credentials always in-memory.
  // - new-policy: credentials must be entered before the flyout runs.
  const isNextReady =
    agentHostsMode === 'existing'
      ? selectedAgentPolicyIds.length > 0 && isCredentialReady
      : isPolicyCreated
        ? isCredentialReady
        : !isPolicyNameLoading && isPolicyFormValid && isCredentialReady;

  const onNextReadyChangeRef = useRef(onNextReadyChange);
  onNextReadyChangeRef.current = onNextReadyChange;
  useEffect(() => {
    onNextReadyChangeRef.current?.(isNextReady);
  }, [isNextReady]);

  // ── Accordion collapse ───────────────────────────────────────────────────
  const [accordionCollapsed, setAccordionCollapsed] = useState(false);

  // ── Policy created callback ───────────────────────────────────────────────
  const handleAgentPolicyCreated = useCallback(
    (policy: AgentPolicy) => {
      setNewAgentPolicy((prev: Partial<NewAgentPolicy>) => ({ ...prev, name: policy.name }));
      setAgentBasedDeployment({
        agentPolicyId: policy.id,
        agentPolicyName: policy.name,
      });
      setAccordionCollapsed(true);
    },
    [setAgentBasedDeployment]
  );

  // ── Existing policy multi-select ──────────────────────────────────────────
  const {
    data: policiesData,
    isLoading: isPoliciesLoading,
    isFetching: isPoliciesFetching,
    isError: isPoliciesError,
  } = useGetAgentPoliciesQuery(
    {
      full: false,
      perPage: 1000,
      sortField: 'name',
      sortOrder: 'asc',
      kuery: `NOT ${LEGACY_AGENT_POLICY_SAVED_OBJECT_TYPE}.supports_agentless:true`,
    },
    { enabled: agentHostsMode === 'existing' }
  );

  const policyOptions = useMemo(() => {
    return (policiesData?.items ?? [])
      .filter(
        (p: AgentPolicy) =>
          // Exclude Fleet-Server and agentless policies — adding an AWS integration there is a footgun.
          !p.is_managed && !p.has_fleet_server && !p.supports_agentless
      )
      .map((p: AgentPolicy) => ({ label: p.name, value: p.id }));
  }, [policiesData]);

  const selectedPolicyOptions = useMemo(
    () => policyOptions.filter((o) => selectedAgentPolicyIds.includes(o.value)),
    [policyOptions, selectedAgentPolicyIds]
  );

  const isEmpty = !isPoliciesLoading && policyOptions.length === 0;

  // After policies load successfully, filter out any persisted ids that no longer exist or are
  // now managed/Fleet-Server policies (deleted between sessions, or policy type changed).
  // Guard on !isPoliciesError: React Query sets isLoading=false on error while policiesData stays
  // undefined, which would produce an empty policyOptions and incorrectly wipe the selection.
  // Guard on !isPoliciesFetching: during a background refetch (stale data shown, fresh fetch in
  // flight) the list may not yet include a just-created policy. Reconcile only once the fresh
  // response has settled, so a newly created policy is not prematurely removed.
  useEffect(() => {
    if (isPoliciesLoading || isPoliciesFetching || isPoliciesError || agentHostsMode !== 'existing')
      return;
    const validIds = new Set(policyOptions.map((o) => o.value));
    const reconciled = selectedAgentPolicyIds.filter((id) => validIds.has(id));
    if (reconciled.length !== selectedAgentPolicyIds.length) {
      setAgentBasedDeployment({ selectedAgentPolicyIds: reconciled });
    }
  }, [
    policyOptions,
    isPoliciesLoading,
    isPoliciesFetching,
    isPoliciesError,
    agentHostsMode,
    selectedAgentPolicyIds,
    setAgentBasedDeployment,
  ]);

  // ── Flyout ────────────────────────────────────────────────────────────────
  const [isFlyoutOpen, setIsFlyoutOpen] = useState(false);

  // ── Deploy readiness ──────────────────────────────────────────────────────
  const handleRetry = useCallback(() => {
    onDeploy(failedInstances.length > 0 ? failedInstances : undefined);
  }, [onDeploy, failedInstances]);

  // The same server error usually applies to every failed instance, so de-duplicate before
  // rendering to avoid repeating one long validation message N times.
  const uniqueErrorMessages = useMemo(() => {
    if (!deployErrors) return [];
    const relevant = failedInstances.length > 0 ? failedInstances : Object.keys(deployErrors);
    return [...new Set(relevant.map((id) => deployErrors[id]).filter(Boolean))];
  }, [deployErrors, failedInstances]);

  return (
    <>
      <DeploymentModeAccordion
        icon="agentApp"
        title={i18n.translate(
          'xpack.fleet.ingestHub.authenticateAndDeployStep.agentBasedSection.title',
          {
            defaultMessage: 'Where to add this integration?',
          }
        )}
        serviceCount={serviceCount}
        isDone={isDone}
        autoCollapse={false}
        forceCollapsed={accordionCollapsed}
        dataTestSubj="agentBasedSection"
        headerButtonTestSubj="agentBasedSection-headerButton"
      >
        <EuiPanel paddingSize="m" hasBorder={false} hasShadow={false}>
          <EuiText size="s">
            <p>
              <FormattedMessage
                id="xpack.fleet.ingestHub.authenticateAndDeployStep.agentBasedSection.description"
                defaultMessage="Deploy an Elastic Agent on your hosts to collect AWS data directly. Use this method for VPC-internal services, credentials that cannot leave your account, or log files on disk."
              />
            </p>
          </EuiText>

          {/* Credential fields — omitted entirely when requiresCredentials=false (packages with no
              credential vars); otherwise shown until the policy is created and credentials are
              in memory (re-shown after Back navigation remount). */}
          {requiresCredentials &&
            (!isPolicyCreated || agentHostsMode === 'existing' || !isCredentialReady) && (
              <>
                <EuiSpacer size="m" />

                {/* Resume callout — credentials are never persisted; user must re-enter them. */}
                {isEditMode && !isCredentialReady && !hasAllStoredSecrets && (
                  <>
                    <KbnWarningCallout
                      announceOnMount
                      size="s"
                      title={i18n.translate(
                        'xpack.fleet.ingestHub.authenticateAndDeployStep.agentBasedSection.resumeCredentialsCallout',
                        {
                          defaultMessage:
                            'Credentials aren’t saved between sessions — re-enter them to continue.',
                        }
                      )}
                      data-test-subj="agentBasedSection-resumeCredentialsCallout"
                    />
                    <EuiSpacer size="m" />
                  </>
                )}

                {/* Credential method selector */}
                <CredentialMethodSelector
                  value={credentialMethod}
                  onChange={handleCredentialMethodChange}
                />

                <EuiSpacer size="m" />

                {/* Credential fields */}
                <Suspense fallback={<EuiLoadingSpinner />}>
                  {isKeysMethod && isStoredSecretsLoading && <EuiLoadingSpinner />}
                  {credentialMethod === 'static_keys' && !isStoredSecretsLoading && (
                    <LazyAwsStaticKeysForm
                      storedSecretFields={storedStaticFields}
                      onReadyChange={setIsCredentialReady}
                      onFieldsChange={(creds) => {
                        notifyStoredCredentialsReplaced(creds);
                        setStaticKeyCreds(creds ?? undefined);
                        // No credentials entered (cleared, or the stored ones were kept): tell the
                        // parent so, instead of letting it fall back to the previous values.
                        if (creds) {
                          notifyCredentialChange('static_keys', { staticCreds: creds });
                        } else {
                          onCredentialsChange?.(undefined);
                        }
                      }}
                      data-test-subj="agentBasedSection-directAccessKeysForm"
                    />
                  )}
                  {credentialMethod === 'temporary_keys' && !isStoredSecretsLoading && (
                    <LazyAwsTemporaryKeysForm
                      storedSecretFields={storedTemporaryFields}
                      onReadyChange={setIsCredentialReady}
                      onFieldsChange={(creds) => {
                        notifyStoredCredentialsReplaced(creds);
                        setTemporaryKeyCreds(creds ?? undefined);
                        if (creds) {
                          notifyCredentialChange('temporary_keys', { tempCreds: creds });
                        } else {
                          onCredentialsChange?.(undefined);
                        }
                      }}
                      data-test-subj="agentBasedSection-temporaryKeysForm"
                    />
                  )}
                  {credentialMethod === 'shared_credentials' && (
                    <SharedCredentialsForm
                      sharedCredentialFile={persistedSharedCredentialFile ?? ''}
                      credentialProfileName={persistedCredentialProfileName ?? ''}
                      onSharedCredentialFileChange={(val) => {
                        setAgentBasedDeployment({ sharedCredentialFile: val });
                        notifyCredentialChange('shared_credentials', { sharedFile: val });
                        // Recompute from both fields: either one non-empty is sufficient.
                        setIsCredentialReady(!!(val || persistedCredentialProfileName));
                      }}
                      onCredentialProfileNameChange={(val) => {
                        setAgentBasedDeployment({ credentialProfileName: val });
                        notifyCredentialChange('shared_credentials', { profileName: val });
                        // Recompute from both fields: either one non-empty is sufficient.
                        setIsCredentialReady(!!(persistedSharedCredentialFile || val));
                      }}
                    />
                  )}
                  {credentialMethod === 'assume_role' && (
                    <AssumeRoleForm
                      roleArn={persistedRoleArn ?? ''}
                      onRoleArnChange={(val) => {
                        setAgentBasedDeployment({ roleArn: val });
                        notifyCredentialChange('assume_role', { arn: val });
                        setIsCredentialReady(!!val);
                      }}
                    />
                  )}
                </Suspense>
                <EuiSpacer size="l" />
              </>
            )}

          <AgentPolicyPanel
            agentHostsMode={agentHostsMode}
            isEditMode={isEditMode}
            isNewPolicyDisabled={isEditMode && hasAgentPolicies}
            isPolicyCreated={isPolicyCreated}
            isCredentialReady={isCredentialReady}
            isPolicyNameLoading={isPolicyNameLoading}
            isPolicyFormValid={isPolicyFormValid}
            newAgentPolicy={newAgentPolicy}
            withSysMonitoring={withSysMonitoring}
            validation={validation}
            policyOptions={policyOptions}
            selectedPolicyOptions={selectedPolicyOptions}
            isPoliciesLoading={isPoliciesLoading}
            isEmpty={isEmpty}
            onHostsModeChange={(mode) => setAgentBasedDeployment({ agentHostsMode: mode })}
            onPoliciesChange={(selected) =>
              setAgentBasedDeployment({
                selectedAgentPolicyIds: selected.map((o) => o.value),
              })
            }
            onAgentPolicyChange={(u) => {
              const updated = { ...newAgentPolicy, ...u };
              setNewAgentPolicy(updated);
              setAgentBasedDeployment({
                agentPolicyName: updated.name as string | undefined,
              });
            }}
            onSysMonitoringChange={(val) => {
              setWithSysMonitoring(val);
              setAgentBasedDeployment({ withSysMonitoring: val });
            }}
            onAddAgentClick={() => setIsFlyoutOpen(true)}
            onAddAnotherAgentClick={() => setIsFlyoutOpen(true)}
            isDeploying={isDeploying}
          />

          {/* Error callout + retry */}
          {hasFailed && !isDeploying && (
            <>
              <EuiSpacer size="m" />
              <KbnDangerCallout
                title={
                  <FormattedMessage
                    id="xpack.fleet.ingestHub.authenticateAndDeployStep.agentBasedSection.errorCallout.title"
                    defaultMessage="Deployment failed"
                  />
                }
                announceOnMount
                data-test-subj="agentBasedSection-errorCallout"
                text={
                  <>
                    <FormattedMessage
                      id="xpack.fleet.ingestHub.authenticateAndDeployStep.agentBasedSection.errorCallout.body"
                      defaultMessage="One or more integrations could not be deployed."
                    />
                    {/* Surface the server's message — a generic string makes validation errors like
                      a missing required var impossible to diagnose from the UI. */}
                    {uniqueErrorMessages.length > 0 && (
                      <ul data-test-subj="agentBasedSection-errorMessages">
                        {uniqueErrorMessages.map((msg) => (
                          <li key={msg}>
                            {/* Fleet's validation errors are newline-separated (one line per
                              invalid var), which HTML would collapse into one run-on line. */}
                            <EuiText size="s" css={{ whiteSpace: 'pre-wrap' }}>
                              {msg}
                            </EuiText>
                          </li>
                        ))}
                      </ul>
                    )}
                  </>
                }
                actionProps={{
                  primary: {
                    children: (
                      <FormattedMessage
                        id="xpack.fleet.ingestHub.authenticateAndDeployStep.agentBasedSection.retryButton"
                        defaultMessage="Retry"
                      />
                    ),
                    onClick: handleRetry,
                    'data-test-subj': 'agentBasedSection-retryButton',
                  },
                }}
              />
            </>
          )}
        </EuiPanel>
      </DeploymentModeAccordion>

      {/* Agent enrollment flyout — outside the accordion so it survives accordion collapsing on
          isDone. The flyout is a portal/overlay regardless of DOM position, but it must be mounted
          to be visible. The accordion unmounts its children when isOpen=false, which would
          discard isFlyoutOpen state and prevent the flyout from showing after a successful deploy. */}
      {isFlyoutOpen && (
        <Suspense fallback={null}>
          <LazyAgentEnrollmentFlyout
            agentPolicy={isPolicyCreated ? ({ id: agentPolicyId } as AgentPolicy) : undefined}
            onClose={() => setIsFlyoutOpen(false)}
            isIntegrationFlow
            hideIncomingDataStep
            hideViewAgentsButton
            onAgentPolicyCreated={!isPolicyCreated ? handleAgentPolicyCreated : undefined}
            defaultAgentPolicyName={!isPolicyCreated ? newAgentPolicy.name : undefined}
            forceCreatePolicy={!isPolicyCreated}
          />
        </Suspense>
      )}
    </>
  );
}
