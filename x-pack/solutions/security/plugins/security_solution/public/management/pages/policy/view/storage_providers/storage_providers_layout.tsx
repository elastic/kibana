/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EuiBasicTableColumn, EuiTableActionsColumnType } from '@elastic/eui';
import {
  EuiBasicTable,
  EuiButton,
  EuiEmptyPrompt,
  EuiPageHeader,
  EuiPageHeaderSection,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
} from '@elastic/eui';
import type { IHttpFetchError } from '@kbn/core-http-browser';
import { useDispatch } from 'react-redux-v7';
import { cloneDeep, isEqual, isObject } from 'lodash';
import { useUserPrivileges } from '../../../../../common/components/user_privileges';
import { useHttp, useToasts } from '../../../../../common/lib/kibana';
import { useUpdateEndpointPolicy } from '../../../../hooks/policy/use_update_endpoint_policy';
import { useSetExportProviderKey } from '../../../../hooks/policy/use_set_export_provider_key';
import { useGetExportProviderKeyStatus } from '../../../../hooks/policy/use_get_export_provider_key_status';
import { sendGetPackagePolicy } from '../../../../services/policies/ingest';
import {
  getExportProviders,
  setExportProviders,
} from '../../../../../../common/endpoint/models/export_providers';
import { MAX_EXPORT_PROVIDERS_PER_POLICY } from '../../../../../../common/endpoint/service/response_actions/export_providers';
import type {
  ExportProvider,
  ExportProviderCredentials,
  ExportProviderKeyStatusItem,
  ImmutableObject,
  PolicyData,
} from '../../../../../../common/endpoint/types';
import { StorageProviderFlyout } from './storage_provider_flyout';
import type { StorageProviderSaveInput } from './storage_provider_flyout';
import { DeleteStorageProviderModal } from './delete_storage_provider_modal';
import {
  ACCOUNT_NAME_COLUMN_LABEL,
  ACTIONS_COLUMN_LABEL,
  ADD_BUTTON_LABEL,
  ADD_CONFLICT_ERROR_MESSAGE,
  CONTAINER_COLUMN_LABEL,
  DEFAULT_SERVICE_URL_LABEL,
  DELETE_ACTION_DESCRIPTION,
  DELETE_ACTION_LABEL,
  DELETE_CONFLICT_ERROR_MESSAGE,
  DELETE_ERROR_TITLE,
  EDIT_ACTION_DESCRIPTION,
  EDIT_ACTION_LABEL,
  EDIT_CONFLICT_ERROR_MESSAGE,
  EMPTY_STATE_TITLE,
  EXPORT_PROVIDER_TYPE_LABELS,
  getAddSuccessMessage,
  getDeleteSuccessMessage,
  getEditSuccessMessage,
  getKeySaveErrorMessage,
  getProviderRemovedMessage,
  KEY_COLUMN_LABEL,
  KEY_CONFLICT_ERROR_MESSAGE,
  KEY_MISSING_LABEL,
  KEY_MISSING_TOOLTIP,
  KEY_STORED_LABEL,
  KEY_UNUSABLE_LABEL,
  KEY_UNUSABLE_REASON_MESSAGES,
  MAX_PROVIDERS_TOOLTIP,
  NAME_COLUMN_LABEL,
  POLICY_CONFLICT_ERROR_MESSAGE,
  PROVIDER_CHANGED_ERROR_MESSAGE,
  SAVE_ERROR_TITLE,
  SERVICE_URL_COLUMN_LABEL,
  STORAGE_PROVIDERS_DESCRIPTION,
  STORAGE_PROVIDERS_TITLE,
  TABLE_CAPTION,
  TYPE_COLUMN_LABEL,
} from './translations';

/** Fleet puts the reason (e.g. which provider field is invalid) in the response body */
const getServerErrorMessage = ({ body, message }: IHttpFetchError): string =>
  isObject(body) && 'message' in body && typeof body.message === 'string' ? body.message : message;

/** Whether Fleet or the key route rejected the request because the policy changed in between */
const isPolicyVersionConflict = (error: IHttpFetchError): boolean => error.response?.status === 409;

/** Which provider the add/edit flyout is open for; `provider` is undefined when adding */
interface FlyoutState {
  /**
   * The provider being edited; updated to the saved provider once its fields are saved, so the
   * "changed since the flyout opened" guard compares a key retry against that, not the one the
   * flyout opened with. A new one resets the flyout's form to it.
   */
  provider?: ExportProvider;
  /**
   * Set once only the key is left to save: the provider's fields were saved, or a key-only save
   * failed. The flyout's fields become read-only and the next Save only retries the key, on the
   * store's policy version once the provider is known to be unchanged in it.
   */
  keyRetry?: {
    /** Why the key save failed; undefined while the first attempt after the fields runs */
    errorMessage?: string;
    successMessage: string;
  };
}

interface SaveProvidersOptions {
  /** Omitted when a later step (the key save) shows the success toast */
  successMessage?: string;
  /** Title of the danger toast shown when the update fails after its flyout/modal is gone */
  errorTitle: string;
  /** Called with the saved policy, now in the store */
  onSuccess: (policyItem: PolicyData) => void;
  /**
   * The policy was saved elsewhere meanwhile: called with the latest providers and policy
   * `version`, now in the store, while the flyout/modal is still open
   */
  onConflict: (latestProviders: readonly ExportProvider[], latestVersion: string) => void;
}

interface SaveProviderKeyParams {
  provider: ExportProvider;
  /** Plaintext; never put into the store or the policy object */
  accountKey: string;
  packagePolicyVersion: string;
  successMessage: string;
}

interface SaveProviderFieldsThenKeyParams {
  provider: ExportProvider;
  /** Plaintext; never put into the store or the policy object */
  accountKey: string;
  successMessage: string;
  onConflict: SaveProvidersOptions['onConflict'];
}

export interface StorageProvidersLayoutProps {
  policy: ImmutableObject<PolicyData>;
}

/**
 * The policy's storage (export) providers. Each add, edit or delete is saved to the package policy
 * right away, with the same list for windows, mac and linux. The storage account key, when entered,
 * is set separately through the dedicated key route; the package policy only ever keeps a reference.
 */
export const StorageProvidersLayout = memo<StorageProvidersLayoutProps>(({ policy }) => {
  const http = useHttp();
  const toasts = useToasts();
  const dispatch = useDispatch();
  const { canWritePolicyManagement } = useUserPrivileges().endpointPrivileges;
  const { mutateAsync: sendPolicyUpdate, isLoading: isSavingPolicy } = useUpdateEndpointPolicy();
  const { setExportProviderKey: sendSetExportProviderKey, isLoading: isSavingKey } =
    useSetExportProviderKey();

  const [flyoutState, setFlyoutState] = useState<FlyoutState | undefined>();
  const [providerToDelete, setProviderToDelete] = useState<ExportProvider | undefined>();
  // Why the last save from the open flyout or modal failed
  const [dialogError, setDialogError] = useState<string | undefined>();
  // Loading the latest policy after a version conflict; the flyout/modal stays busy meanwhile
  const [isReloadingPolicy, setIsReloadingPolicy] = useState(false);
  const isBusy = isSavingPolicy || isSavingKey || isReloadingPolicy;

  const providers = useMemo(
    () => getExportProviders(policy.inputs[0].config.policy.value),
    [policy]
  );
  const hasKeyReferences = useMemo(
    () => providers.some(({ credentials }) => credentials !== undefined),
    [providers]
  );
  // Until it loads, or if it fails, each key reference shows as stored: the tab stays usable.
  // A failed refetch keeps the last data, which is ignored too.
  const { data: keyStatusResponse, isError: isKeyStatusError } = useGetExportProviderKeyStatus(
    policy.id,
    policy.version,
    { enabled: hasKeyReferences }
  );
  const keyStatusById = useMemo(
    () =>
      new Map<string, ExportProviderKeyStatusItem>(
        isKeyStatusError
          ? []
          : (keyStatusResponse?.items ?? []).map((item) => [item.provider_id, item])
      ),
    [isKeyStatusError, keyStatusResponse]
  );
  const isAtLimit = providers.length >= MAX_EXPORT_PROVIDERS_PER_POLICY;
  const keyErrorMessage = flyoutState?.keyRetry?.errorMessage;
  const isKeyOnlyRetry = flyoutState?.keyRetry !== undefined;

  // Whether a flyout or modal is open to show an update's error; false once this tab unmounts
  const isDialogOpenRef = useRef(false);
  useEffect(() => {
    isDialogOpenRef.current = flyoutState !== undefined || providerToDelete !== undefined;
    return () => {
      isDialogOpenRef.current = false;
    };
  }, [flyoutState, providerToDelete]);

  /** Loads the latest policy into the store; undefined if that fails */
  const loadLatestPolicy = useCallback(async (): Promise<PolicyData | undefined> => {
    setIsReloadingPolicy(true);
    try {
      const { item: latestPolicy } = await sendGetPackagePolicy(http, policy.id);
      dispatch({ type: 'serverReturnedPolicyDetailsData', payload: { policyItem: latestPolicy } });
      return latestPolicy;
    } catch {
      return undefined;
    } finally {
      setIsReloadingPolicy(false);
    }
  }, [dispatch, http, policy.id]);

  /** Saves `nextProviders` into `policy`, the latest version from the store */
  const saveProviders = useCallback(
    (
      nextProviders: readonly ExportProvider[],
      { successMessage, errorTitle, onSuccess, onConflict }: SaveProvidersOptions
    ) => {
      const update = cloneDeep(policy as PolicyData);
      update.inputs[0].config.policy.value = setExportProviders(
        update.inputs[0].config.policy.value,
        nextProviders
      );

      setDialogError(undefined);
      // Handled on the returned promise, not with `mutate`'s per-call `onSuccess`: that one doesn't
      // run once this tab unmounts, so the store would keep the old policy (and its `version`)
      sendPolicyUpdate({ policy: update })
        .then(({ item: policyItem }) => {
          if (successMessage) {
            toasts.addSuccess({
              title: successMessage,
              'data-test-subj': 'storageProvidersSaveSuccessToast',
            });
          }
          // The policy details store isn't refreshed by the update itself
          dispatch({ type: 'serverReturnedPolicyDetailsData', payload: { policyItem } });
          onSuccess(policyItem);
        })
        .catch(async (error: IHttpFetchError) => {
          // Fleet rejects an update based on an older policy `version` (the policy was saved
          // elsewhere meanwhile). Without loading the latest policy, every retry would fail again.
          // If it can't be loaded, the server's error is shown.
          const latestPolicy = isPolicyVersionConflict(error)
            ? await loadLatestPolicy()
            : undefined;

          // An open flyout or modal shows the error; without one (the tab was left while the
          // request was pending), nothing would
          if (!isDialogOpenRef.current) {
            toasts.addDanger({
              title: errorTitle,
              text: latestPolicy ? POLICY_CONFLICT_ERROR_MESSAGE : getServerErrorMessage(error),
              'data-test-subj': 'storageProvidersSaveFailureToast',
            });
          } else if (latestPolicy) {
            onConflict(
              getExportProviders(latestPolicy.inputs[0].config.policy.value),
              latestPolicy.version ?? ''
            );
          } else {
            setDialogError(getServerErrorMessage(error));
          }
        });
    },
    [dispatch, loadLatestPolicy, policy, sendPolicyUpdate, toasts]
  );

  const closeFlyout = useCallback(() => setFlyoutState(undefined), []);
  const closeDeleteModal = useCallback(() => setProviderToDelete(undefined), []);

  const resetDialogErrors = useCallback(() => setDialogError(undefined), []);

  const openAddFlyout = useCallback(() => {
    resetDialogErrors();
    setFlyoutState({});
  }, [resetDialogErrors]);

  const openEditFlyout = useCallback(
    (provider: ExportProvider) => {
      resetDialogErrors();
      setFlyoutState({ provider });
    },
    [resetDialogErrors]
  );

  const openDeleteModal = useCallback(
    (provider: ExportProvider) => {
      resetDialogErrors();
      setProviderToDelete(provider);
    },
    [resetDialogErrors]
  );

  /**
   * Checks the provider the edit flyout opened with against `latestProviders`. Removed or renamed:
   * closes the flyout. Changed: the flyout shows its latest version instead of the user's edits.
   * Returns whether it's unchanged.
   */
  const checkEditedProvider = useCallback(
    (opened: ExportProvider, latestProviders: readonly ExportProvider[]): boolean => {
      const latest = latestProviders.find(({ id }) => id === opened.id);
      if (!latest) {
        setFlyoutState(undefined);
        toasts.addDanger({
          title: SAVE_ERROR_TITLE,
          text: getProviderRemovedMessage(opened.id),
          'data-test-subj': 'storageProvidersSaveFailureToast',
        });
        return false;
      }
      // Whole providers, `credentials` included: both sides carry the reference as the server
      // stored it, so a key that wasn't touched doesn't count as a change
      if (!isEqual(latest, opened)) {
        setFlyoutState({ provider: latest });
        setDialogError(PROVIDER_CHANGED_ERROR_MESSAGE);
        return false;
      }
      return true;
    },
    [toasts]
  );

  /** Whether the provider to delete is in `latestProviders`; if it isn't, closes the modal */
  const checkProviderToDelete = useCallback(
    (provider: ExportProvider, latestProviders: readonly ExportProvider[]): boolean => {
      if (latestProviders.some(({ id }) => id === provider.id)) {
        return true;
      }
      setProviderToDelete(undefined);
      toasts.addDanger({
        title: DELETE_ERROR_TITLE,
        text: getProviderRemovedMessage(provider.id),
        'data-test-subj': 'storageProvidersSaveFailureToast',
      });
      return false;
    },
    [toasts]
  );

  /** Sets or replaces the storage account key of `provider` through the dedicated key route */
  const saveProviderKey = useCallback(
    ({ provider, accountKey, packagePolicyVersion, successMessage }: SaveProviderKeyParams) => {
      setDialogError(undefined);
      sendSetExportProviderKey({
        packagePolicyId: policy.id,
        providerId: provider.id,
        accountKey,
        packagePolicyVersion,
      })
        .then(({ item: policyItem }) => {
          toasts.addSuccess({
            title: successMessage,
            'data-test-subj': 'storageProvidersSaveSuccessToast',
          });
          dispatch({ type: 'serverReturnedPolicyDetailsData', payload: { policyItem } });
          closeFlyout();
        })
        .catch(async (error: IHttpFetchError) => {
          // As with a policy update: without loading the latest policy, every retry would fail
          // again. If it can't be loaded, the server's error is shown.
          const latestPolicy = isPolicyVersionConflict(error)
            ? await loadLatestPolicy()
            : undefined;

          if (!isDialogOpenRef.current) {
            toasts.addDanger({
              title: SAVE_ERROR_TITLE,
              text: latestPolicy ? POLICY_CONFLICT_ERROR_MESSAGE : getServerErrorMessage(error),
              'data-test-subj': 'storageProvidersSaveFailureToast',
            });
            return;
          }
          if (
            latestPolicy &&
            !checkEditedProvider(
              provider,
              getExportProviders(latestPolicy.inputs[0].config.policy.value)
            )
          ) {
            return;
          }
          // The provider's fields are already saved; only the key save is retried, on the store's
          // policy version (the latest one after a conflict) once the provider is unchanged in it
          setFlyoutState((prev) =>
            prev
              ? {
                  ...prev,
                  provider,
                  keyRetry: {
                    successMessage,
                    errorMessage: latestPolicy
                      ? KEY_CONFLICT_ERROR_MESSAGE
                      : getKeySaveErrorMessage(getServerErrorMessage(error)),
                  },
                }
              : prev
          );
        });
    },
    [
      checkEditedProvider,
      closeFlyout,
      dispatch,
      loadLatestPolicy,
      policy.id,
      sendSetExportProviderKey,
      toasts,
    ]
  );

  /**
   * Saves the provider's fields first, then its new key with the version step 1 returned. A
   * conflict on step 1 is handled like any other policy update.
   */
  const saveProviderFieldsThenKey = useCallback(
    (
      nextProviders: readonly ExportProvider[],
      { provider, accountKey, successMessage, onConflict }: SaveProviderFieldsThenKeyParams
    ) => {
      saveProviders(nextProviders, {
        errorTitle: SAVE_ERROR_TITLE,
        onConflict,
        onSuccess: (policyItem) => {
          const packagePolicyVersion = policyItem.version ?? '';
          // The fields are saved from here on, as the server stored them (it drops a key reference
          // it doesn't accept), so a key retry compares against that provider
          const storedProvider =
            getExportProviders(policyItem.inputs[0].config.policy.value).find(
              ({ id }) => id === provider.id
            ) ?? provider;
          setFlyoutState((prev) =>
            prev
              ? {
                  ...prev,
                  provider: storedProvider,
                  keyRetry: { successMessage },
                }
              : prev
          );
          saveProviderKey({
            provider: storedProvider,
            accountKey,
            packagePolicyVersion,
            successMessage,
          });
        },
      });
    },
    [saveProviderKey, saveProviders]
  );

  const handleFlyoutSave = useCallback(
    ({ provider, accountKey }: StorageProviderSaveInput) => {
      if (!flyoutState) {
        return;
      }
      const { provider: opened, keyRetry } = flyoutState;

      // Saving over a provider changed since the flyout opened (elsewhere, or by an earlier save
      // that finished after the tab was left) would silently undo that change
      if (opened && !checkEditedProvider(opened, providers)) {
        return;
      }

      // Retrying only the key: the provider's fields are already saved
      if (keyRetry) {
        if (accountKey) {
          saveProviderKey({
            provider,
            accountKey,
            packagePolicyVersion: policy.version ?? '',
            successMessage: keyRetry.successMessage,
          });
        }
        return;
      }

      const successMessage = opened
        ? getEditSuccessMessage(provider.id)
        : getAddSuccessMessage(provider.id);

      if (opened && isEqual(provider, opened)) {
        // Key-only save: the fields didn't change, so step 1 is skipped. The provider is unchanged
        // in the store's policy (checked above), so the key is saved on that version
        if (accountKey) {
          saveProviderKey({
            provider,
            accountKey,
            packagePolicyVersion: policy.version ?? '',
            successMessage,
          });
        }
        return;
      }

      // Matched by the saved id: a rename changes `id` in place, keeping the provider's position
      const nextProviders = opened
        ? providers.map((existing) => (existing.id === opened.id ? provider : existing))
        : [...providers, provider];
      const onConflict = (latestProviders: readonly ExportProvider[]) => {
        if (!opened) {
          // Nothing to overwrite; the name check now runs against the latest providers
          setDialogError(ADD_CONFLICT_ERROR_MESSAGE);
        } else if (checkEditedProvider(opened, latestProviders)) {
          setDialogError(EDIT_CONFLICT_ERROR_MESSAGE);
        }
      };

      if (accountKey) {
        saveProviderFieldsThenKey(nextProviders, {
          provider,
          accountKey,
          successMessage,
          onConflict,
        });
        return;
      }
      saveProviders(nextProviders, {
        successMessage,
        errorTitle: SAVE_ERROR_TITLE,
        onSuccess: closeFlyout,
        onConflict,
      });
    },
    [
      checkEditedProvider,
      closeFlyout,
      flyoutState,
      policy.version,
      providers,
      saveProviderFieldsThenKey,
      saveProviderKey,
      saveProviders,
    ]
  );

  const handleDeleteConfirm = useCallback(() => {
    if (!providerToDelete || !checkProviderToDelete(providerToDelete, providers)) {
      return;
    }
    saveProviders(
      providers.filter(({ id }) => id !== providerToDelete.id),
      {
        successMessage: getDeleteSuccessMessage(providerToDelete.id),
        errorTitle: DELETE_ERROR_TITLE,
        onSuccess: closeDeleteModal,
        onConflict: (latestProviders) => {
          if (checkProviderToDelete(providerToDelete, latestProviders)) {
            // The modal shows the latest version, e.g. with the key notice for a key set meanwhile
            setProviderToDelete(latestProviders.find(({ id }) => id === providerToDelete.id));
            setDialogError(DELETE_CONFLICT_ERROR_MESSAGE);
          }
        },
      }
    );
  }, [checkProviderToDelete, closeDeleteModal, providerToDelete, providers, saveProviders]);

  const otherIds = useMemo(
    () => providers.map(({ id }) => id).filter((id) => id !== flyoutState?.provider?.id),
    [flyoutState?.provider?.id, providers]
  );

  const columns = useMemo<Array<EuiBasicTableColumn<ExportProvider>>>(
    () => [
      { field: 'id', name: NAME_COLUMN_LABEL, truncateText: true },
      {
        field: 'type',
        name: TYPE_COLUMN_LABEL,
        render: (type: ExportProvider['type']) => EXPORT_PROVIDER_TYPE_LABELS[type],
      },
      { field: 'account_name', name: ACCOUNT_NAME_COLUMN_LABEL, truncateText: true },
      { field: 'container', name: CONTAINER_COLUMN_LABEL, truncateText: true },
      {
        field: 'credentials',
        name: KEY_COLUMN_LABEL,
        render: (credentials: ExportProviderCredentials | undefined, { id }: ExportProvider) => {
          if (!credentials) {
            return (
              <EuiToolTip content={KEY_MISSING_TOOLTIP}>
                <span tabIndex={0} data-test-subj={`storageProvidersKeyColumn-${id}`}>
                  {KEY_MISSING_LABEL}
                </span>
              </EuiToolTip>
            );
          }
          const keyStatus = keyStatusById.get(id);
          if (keyStatus?.status === 'unusable' && keyStatus.reason) {
            return (
              <EuiToolTip content={KEY_UNUSABLE_REASON_MESSAGES[keyStatus.reason]}>
                <span tabIndex={0} data-test-subj={`storageProvidersKeyColumn-${id}`}>
                  {KEY_UNUSABLE_LABEL}
                </span>
              </EuiToolTip>
            );
          }
          return <span data-test-subj={`storageProvidersKeyColumn-${id}`}>{KEY_STORED_LABEL}</span>;
        },
      },
      {
        field: 'service_url',
        name: SERVICE_URL_COLUMN_LABEL,
        truncateText: true,
        render: (serviceUrl?: string) => serviceUrl ?? DEFAULT_SERVICE_URL_LABEL,
      },
      ...(canWritePolicyManagement
        ? [
            {
              name: ACTIONS_COLUMN_LABEL,
              actions: [
                {
                  name: EDIT_ACTION_LABEL,
                  description: EDIT_ACTION_DESCRIPTION,
                  type: 'icon',
                  icon: 'pencil',
                  onClick: openEditFlyout,
                  'data-test-subj': 'storageProvidersEditAction',
                },
                {
                  name: DELETE_ACTION_LABEL,
                  description: DELETE_ACTION_DESCRIPTION,
                  type: 'icon',
                  icon: 'trash',
                  color: 'danger',
                  onClick: openDeleteModal,
                  'data-test-subj': 'storageProvidersDeleteAction',
                },
              ],
            } satisfies EuiTableActionsColumnType<ExportProvider>,
          ]
        : []),
    ],
    [canWritePolicyManagement, keyStatusById, openDeleteModal, openEditFlyout]
  );

  const addButton = (
    <EuiToolTip content={isAtLimit ? MAX_PROVIDERS_TOOLTIP : undefined}>
      <EuiButton
        fill
        iconType="plusCircle"
        onClick={openAddFlyout}
        disabled={isAtLimit}
        data-test-subj="storageProvidersAddButton"
      >
        {ADD_BUTTON_LABEL}
      </EuiButton>
    </EuiToolTip>
  );

  return (
    <div data-test-subj="storageProvidersLayout">
      {providers.length === 0 ? (
        <EuiEmptyPrompt
          color="subdued"
          iconType="storage"
          title={<h2>{EMPTY_STATE_TITLE}</h2>}
          body={<p>{STORAGE_PROVIDERS_DESCRIPTION}</p>}
          actions={canWritePolicyManagement ? addButton : undefined}
          data-test-subj="storageProvidersEmptyState"
        />
      ) : (
        <>
          <EuiPageHeader alignItems="center">
            <EuiPageHeaderSection>
              <EuiTitle size="m">
                <h2>{STORAGE_PROVIDERS_TITLE}</h2>
              </EuiTitle>
              <EuiSpacer size="s" />
              <EuiText size="xs" data-test-subj="storageProvidersDescription">
                <p>{STORAGE_PROVIDERS_DESCRIPTION}</p>
              </EuiText>
            </EuiPageHeaderSection>
            {canWritePolicyManagement && <EuiPageHeaderSection>{addButton}</EuiPageHeaderSection>}
          </EuiPageHeader>
          <EuiSpacer size="l" />
          <EuiBasicTable<ExportProvider>
            items={providers}
            itemId="id"
            columns={columns}
            rowHeader="id"
            tableCaption={TABLE_CAPTION}
            rowProps={({ id }) => ({ 'data-test-subj': `storageProvidersTableRow-${id}` })}
            data-test-subj="storageProvidersTable"
          />
        </>
      )}
      {flyoutState && (
        <StorageProviderFlyout
          provider={flyoutState.provider}
          otherIds={otherIds}
          isSaving={isBusy}
          errorMessage={dialogError}
          keyErrorMessage={keyErrorMessage}
          isKeyOnlyRetry={isKeyOnlyRetry}
          keyStatus={flyoutState.provider ? keyStatusById.get(flyoutState.provider.id) : undefined}
          onSave={handleFlyoutSave}
          onClose={closeFlyout}
        />
      )}
      {providerToDelete && (
        <DeleteStorageProviderModal
          provider={providerToDelete}
          isDeleting={isBusy}
          errorMessage={dialogError}
          onConfirm={handleDeleteConfirm}
          onCancel={closeDeleteModal}
        />
      )}
    </div>
  );
});

StorageProvidersLayout.displayName = 'StorageProvidersLayout';
