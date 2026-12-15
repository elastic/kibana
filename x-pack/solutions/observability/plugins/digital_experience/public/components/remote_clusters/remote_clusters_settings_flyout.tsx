/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiComboBox,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiForm,
  EuiFormRow,
  EuiSkeletonText,
  EuiSpacer,
  EuiSwitch,
  EuiTitle,
  useGeneratedHtmlId,
  type EuiComboBoxOptionOption,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { useAbortableAsync } from '@kbn/react-hooks';
import { KbnDangerCallout, KbnInfoCallout } from '@kbn/ui-callout';
import type {
  RemoteCluster,
  RemoteClustersSettings,
  RemoteClustersSettingsResponse,
} from '../../../common/indices';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, REMOTE_CLUSTERS_EBT_ELEMENTS } from '../../ebt_constants';
import { useApiClient } from '../../hooks/use_api_client';
import { httpErrorMessage } from '../../utils/http_error_message';
import { LoadErrorPrompt } from '../load_error_prompt';

const TITLE = i18n.translate('xpack.digitalExperience.remoteClusters.settings.title', {
  defaultMessage: 'Remote clusters',
});

const notFoundLabel = (name: string): string =>
  i18n.translate('xpack.digitalExperience.remoteClusters.settings.notFoundOption', {
    defaultMessage: '{name} (not found)',
    values: { name },
  });

/**
 * The remote clusters to pick from: every one of this cluster, and the selected ones it no longer
 * has, so a removed cluster can still be cleared from the selection.
 */
const toOptions = (
  remoteClusters: readonly RemoteCluster[],
  selected: readonly string[]
): Array<EuiComboBoxOptionOption<string>> => {
  const known = new Map(remoteClusters.map((cluster) => [cluster.name, cluster]));
  const names = [...new Set([...known.keys(), ...selected])].sort((a, b) => a.localeCompare(b));
  return names.map((name) => ({
    key: name,
    value: name,
    label: known.has(name) ? name : notFoundLabel(name),
  }));
};

const sameSettings = (a: RemoteClustersSettings, b: RemoteClustersSettings): boolean =>
  a.useAllRemoteClusters === b.useAllRemoteClusters &&
  a.selectedRemoteClusters.length === b.selectedRemoteClusters.length &&
  a.selectedRemoteClusters.every((name) => b.selectedRemoteClusters.includes(name));

function RemoteClustersSettingsForm({
  loaded,
  onClose,
  onSaved,
}: {
  loaded: RemoteClustersSettingsResponse;
  onClose: () => void;
  onSaved: (settings: RemoteClustersSettings) => void;
}) {
  const apiClient = useApiClient();
  const { settings, remoteClusters = [] } = loaded;
  const [draft, setDraft] = useState<RemoteClustersSettings>(settings);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<Error>();
  const options = useMemo(
    () => toOptions(remoteClusters, draft.selectedRemoteClusters),
    [remoteClusters, draft.selectedRemoteClusters]
  );
  const selectedOptions = options.filter(({ value }) =>
    draft.selectedRemoteClusters.includes(String(value))
  );

  const save = async () => {
    setSaving(true);
    setSaveError(undefined);
    try {
      const response = await apiClient.fetch('PUT /internal/digital_experience/settings', {
        params: { body: draft },
      });
      onSaved(response.settings);
    } catch (error) {
      setSaveError(error);
      setSaving(false);
    }
  };

  return (
    <>
      <EuiFlyoutBody>
        <KbnInfoCallout
          size="s"
          title={i18n.translate('xpack.digitalExperience.remoteClusters.settings.scopeTitle', {
            defaultMessage: 'Applies to this space',
          })}
          text={i18n.translate('xpack.digitalExperience.remoteClusters.settings.scopeText', {
            defaultMessage:
              'Digital Experience searches the selected remote clusters with cross-cluster search, besides this cluster. Each remote cluster needs its own session summaries to show its sessions, so turn sessions on in the Kibana of every remote cluster.',
          })}
        />
        <EuiSpacer size="l" />
        {saveError && (
          <>
            <KbnDangerCallout
              data-test-subj="digitalExperienceRemoteClustersSaveError"
              announceOnMount
              size="s"
              title={i18n.translate('xpack.digitalExperience.remoteClusters.settings.saveError', {
                defaultMessage: 'Could not save the settings',
              })}
              text={httpErrorMessage(saveError)}
            />
            <EuiSpacer size="m" />
          </>
        )}
        <EuiForm component="form" onSubmit={(event) => event.preventDefault()} fullWidth>
          <EuiFormRow
            helpText={i18n.translate('xpack.digitalExperience.remoteClusters.settings.allHelp', {
              defaultMessage:
                'Includes the remote clusters added later too. A cluster that is down is skipped.',
            })}
          >
            <EuiSwitch
              data-test-subj="digitalExperienceRemoteClustersUseAll"
              label={i18n.translate('xpack.digitalExperience.remoteClusters.settings.allLabel', {
                defaultMessage: 'Search all remote clusters',
              })}
              checked={draft.useAllRemoteClusters}
              onChange={(event) =>
                setDraft({ ...draft, useAllRemoteClusters: event.target.checked })
              }
            />
          </EuiFormRow>
          {!draft.useAllRemoteClusters && (
            <EuiFormRow
              label={i18n.translate(
                'xpack.digitalExperience.remoteClusters.settings.clustersLabel',
                {
                  defaultMessage: 'Remote clusters',
                }
              )}
              helpText={
                remoteClusters.length === 0
                  ? i18n.translate('xpack.digitalExperience.remoteClusters.settings.noClusters', {
                      defaultMessage:
                        'This cluster has no remote clusters. Add them in Stack Management first.',
                    })
                  : i18n.translate('xpack.digitalExperience.remoteClusters.settings.clustersHelp', {
                      defaultMessage: 'A cluster that is down is skipped, and the page says which.',
                    })
              }
            >
              <EuiComboBox
                data-test-subj="digitalExperienceRemoteClustersSelect"
                aria-label={i18n.translate(
                  'xpack.digitalExperience.remoteClusters.settings.clustersAria',
                  { defaultMessage: 'Remote clusters to search' }
                )}
                placeholder={i18n.translate(
                  'xpack.digitalExperience.remoteClusters.settings.clustersPlaceholder',
                  { defaultMessage: 'Select remote clusters' }
                )}
                options={options}
                selectedOptions={selectedOptions}
                isClearable
                onChange={(chosen) =>
                  setDraft({
                    ...draft,
                    selectedRemoteClusters: chosen.map(({ value }) => String(value)),
                  })
                }
              />
            </EuiFormRow>
          )}
        </EuiForm>
      </EuiFlyoutBody>
      <EuiFlyoutFooter>
        <EuiFlexGroup justifyContent="spaceBetween" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              onClick={onClose}
              data-test-subj="digitalExperienceRemoteClustersCancel"
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CANCEL_REMOTE_CLUSTERS_SETTINGS,
                element: REMOTE_CLUSTERS_EBT_ELEMENTS.SETTINGS_CANCEL,
              })}
            >
              {i18n.translate('xpack.digitalExperience.remoteClusters.settings.cancel', {
                defaultMessage: 'Cancel',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButton
              fill
              isDisabled={sameSettings(draft, settings)}
              isLoading={saving}
              onClick={save}
              data-test-subj="digitalExperienceRemoteClustersSave"
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SAVE_REMOTE_CLUSTERS_SETTINGS,
                element: REMOTE_CLUSTERS_EBT_ELEMENTS.SETTINGS_SAVE,
              })}
            >
              {i18n.translate('xpack.digitalExperience.remoteClusters.settings.save', {
                defaultMessage: 'Save settings',
              })}
            </EuiButton>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutFooter>
    </>
  );
}

/** Which remote clusters the views search, besides this one. */
export function RemoteClustersSettingsFlyout({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: (settings: RemoteClustersSettings) => void;
}) {
  const apiClient = useApiClient();
  const titleId = useGeneratedHtmlId({ prefix: 'digitalExperienceRemoteClusters' });
  const {
    value: loaded,
    error,
    refresh,
  } = useAbortableAsync(
    ({ signal }) => apiClient.fetch('GET /internal/digital_experience/settings', { signal }),
    [apiClient]
  );

  const renderBody = () => {
    if (loaded) {
      return <RemoteClustersSettingsForm loaded={loaded} onClose={onClose} onSaved={onSaved} />;
    }
    return (
      <EuiFlyoutBody>
        {error ? (
          <LoadErrorPrompt
            data-test-subj="digitalExperienceRemoteClustersError"
            retryDataTestSubj="digitalExperienceRemoteClustersRetry"
            retryEbtElement={REMOTE_CLUSTERS_EBT_ELEMENTS.SETTINGS_RETRY}
            title={i18n.translate('xpack.digitalExperience.remoteClusters.settings.loadError', {
              defaultMessage: 'Could not load the settings',
            })}
            error={error}
            onRetry={refresh}
          />
        ) : (
          <EuiSkeletonText lines={4} />
        )}
      </EuiFlyoutBody>
    );
  };

  return (
    <EuiFlyout
      onClose={onClose}
      size="s"
      aria-labelledby={titleId}
      data-test-subj="digitalExperienceRemoteClustersFlyout"
    >
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="m">
          <h2 id={titleId}>{TITLE}</h2>
        </EuiTitle>
      </EuiFlyoutHeader>
      {renderBody()}
    </EuiFlyout>
  );
}
