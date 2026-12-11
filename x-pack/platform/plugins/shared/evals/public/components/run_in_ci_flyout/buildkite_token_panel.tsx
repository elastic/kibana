/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiCodeBlock,
  EuiFieldPassword,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiLink,
  EuiLoadingSpinner,
  EuiSpacer,
  EuiText,
} from '@elastic/eui';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { KbnDangerCallout, KbnInfoCallout } from '@kbn/ui-callout';
import { BUILDKITE_NEW_TOKEN_URL } from '../../../common/ci_runs/ci_runs';
import { useCiTokenStatus, useDeleteCiToken, useSaveCiToken } from '../../hooks/use_ci_runs_api';
import { runInCiStrings } from './translations';

// `bk auth login` lists organizations after the OAuth exchange, so it also needs `read_organizations`.
const BK_CLI_COMMANDS = `bk auth login --org elastic --scopes "read_builds write_builds read_pipelines read_organizations"
bk auth token | pbcopy`;

const TokenForm: React.FC<{ onSaved: () => void; onCancel?: () => void }> = ({
  onSaved,
  onCancel,
}) => {
  const { services } = useKibana();
  const toasts = services.notifications?.toasts;
  const [token, setToken] = useState('');
  const saveToken = useSaveCiToken();

  const save = () =>
    saveToken.mutate(token.trim(), {
      onSuccess: () => {
        setToken('');
        toasts?.addSuccess(runInCiStrings.tokenSaved);
        onSaved();
      },
      onError: (error) =>
        toasts?.addError(error as Error, { title: runInCiStrings.tokenSaveError }),
    });

  return (
    <EuiFlexGroup gutterSize="s" alignItems="flexEnd" responsive={false}>
      <EuiFlexItem>
        <EuiFormRow label={runInCiStrings.tokenFieldLabel} fullWidth>
          <EuiFieldPassword
            type="dual"
            fullWidth
            value={token}
            onChange={(event) => setToken(event.target.value)}
            autoComplete="off"
            data-test-subj="evalsRunInCiTokenField"
          />
        </EuiFormRow>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiButton
          onClick={save}
          isLoading={saveToken.isLoading}
          isDisabled={!token.trim()}
          data-test-subj="evalsRunInCiSaveToken"
        >
          {runInCiStrings.tokenSave}
        </EuiButton>
      </EuiFlexItem>
      {onCancel && (
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty onClick={onCancel}>{runInCiStrings.tokenCancelReplace}</EuiButtonEmpty>
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  );
};

/** Lets the current user connect, replace or remove their personal Buildkite token. */
export const BuildkiteTokenPanel: React.FC<{
  /** Called after the user connects for the first time. */
  onConnected?: () => void;
}> = ({ onConnected }) => {
  const { services } = useKibana();
  const toasts = services.notifications?.toasts;
  const { data: status, isLoading, error } = useCiTokenStatus();
  const deleteToken = useDeleteCiToken();
  const [isReplacing, setIsReplacing] = useState(false);

  if (isLoading) {
    return <EuiLoadingSpinner size="m" />;
  }

  if (error) {
    return (
      <KbnDangerCallout
        title={runInCiStrings.tokenLoadError}
        text={<p>{(error as Error).message}</p>}
      />
    );
  }

  if (status?.configured) {
    return (
      <>
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
          <EuiFlexItem>
            <EuiText size="s" data-test-subj="evalsRunInCiTokenConfigured">
              {runInCiStrings.getTokenConfigured(status.updated_at)}
            </EuiText>
          </EuiFlexItem>
          {!isReplacing && (
            <>
              <EuiFlexItem grow={false}>
                <EuiButtonEmpty size="s" onClick={() => setIsReplacing(true)}>
                  {runInCiStrings.tokenReplace}
                </EuiButtonEmpty>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiButtonEmpty
                  size="s"
                  color="danger"
                  isLoading={deleteToken.isLoading}
                  onClick={() =>
                    deleteToken.mutate(undefined, {
                      onSuccess: () => toasts?.addSuccess(runInCiStrings.tokenRemoved),
                      onError: (deleteError) =>
                        toasts?.addError(deleteError as Error, {
                          title: runInCiStrings.tokenRemoveError,
                        }),
                    })
                  }
                  data-test-subj="evalsRunInCiRemoveToken"
                >
                  {runInCiStrings.tokenRemove}
                </EuiButtonEmpty>
              </EuiFlexItem>
            </>
          )}
        </EuiFlexGroup>
        {isReplacing && (
          <>
            <EuiSpacer size="s" />
            <TokenForm
              onSaved={() => setIsReplacing(false)}
              onCancel={() => setIsReplacing(false)}
            />
          </>
        )}
      </>
    );
  }

  return (
    <KbnInfoCallout
      title={runInCiStrings.tokenMissingTitle}
      data-test-subj="evalsRunInCiTokenMissing"
      text={
        <>
          <EuiText size="s">
            <ol>
              <li>
                <EuiLink
                  href={BUILDKITE_NEW_TOKEN_URL}
                  target="_blank"
                  external
                  data-test-subj="evalsBuildkiteNewTokenLink"
                >
                  {runInCiStrings.tokenStepCreate}
                </EuiLink>
                . {runInCiStrings.tokenStepCreateHint}
              </li>
              <li>{runInCiStrings.tokenStepScopes}</li>
              <li>{runInCiStrings.tokenStepPaste}</li>
            </ol>
            <p>
              <strong>{runInCiStrings.tokenCliTitle}</strong>
            </p>
          </EuiText>
          <EuiCodeBlock language="bash" fontSize="s" paddingSize="s" isCopyable>
            {BK_CLI_COMMANDS}
          </EuiCodeBlock>
          <EuiText size="xs" color="subdued">
            <p>{runInCiStrings.tokenCliCaveat}</p>
          </EuiText>
          <EuiSpacer size="m" />
          <TokenForm onSaved={() => onConnected?.()} />
        </>
      }
    />
  );
};
