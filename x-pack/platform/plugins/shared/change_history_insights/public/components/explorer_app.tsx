/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FormEvent } from 'react';
import React, { useEffect, useState } from 'react';
import type { EuiComboBoxOptionOption } from '@elastic/eui';
import {
  EuiButton,
  EuiComboBox,
  EuiEmptyPrompt,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiForm,
  EuiFormRow,
  EuiPageTemplate,
  EuiSelect,
  EuiSkeletonText,
  EuiSpacer,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { HttpStart } from '@kbn/core-http-browser';
import { KbnDangerCallout } from '@kbn/ui-callout';
import type { ProviderSummary } from '../../common';
import { fetchProviderObjects, fetchProviders, getErrorMessage } from '../api/insights_client';
import { ChangeHistoryInsightsView } from './change_history_insights';

const SEARCH_DEBOUNCE_MS = 300;

export interface ExplorerAppProps {
  readonly http: HttpStart;
}

type ProvidersState =
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly error: Error }
  | {
      readonly status: 'ready';
      readonly providers: readonly ProviderSummary[];
    };

interface ObjectPickerProps {
  readonly http: HttpStart;
  readonly provider: ProviderSummary;
  readonly onSelect: (objectId: string | undefined) => void;
}

const objectFieldLabel = i18n.translate('xpack.changeHistoryInsights.explorer.objectLabel', {
  defaultMessage: 'Object',
});

const ObjectSearch = ({ http, provider, onSelect }: ObjectPickerProps) => {
  const [search, setSearch] = useState('');
  const [options, setOptions] = useState<Array<EuiComboBoxOptionOption<string>>>([]);
  const [selected, setSelected] = useState<Array<EuiComboBoxOptionOption<string>>>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<Error>();

  useEffect(() => {
    const controller = new AbortController();
    setIsLoading(true);
    const timeout = setTimeout(
      () => {
        fetchProviderObjects(http, {
          providerId: provider.id,
          search: search || undefined,
          signal: controller.signal,
        })
          .then(({ objects }) => {
            if (controller.signal.aborted) {
              return;
            }
            setOptions(
              objects.map(({ id, title }) => ({
                key: id,
                label: title,
                value: id,
              }))
            );
            setError(undefined);
            setIsLoading(false);
          })
          .catch((searchError: Error) => {
            if (controller.signal.aborted) {
              return;
            }
            setOptions([]);
            setError(searchError);
            setIsLoading(false);
          });
      },
      search ? SEARCH_DEBOUNCE_MS : 0
    );
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [http, provider.id, search]);

  const select = (selection: Array<EuiComboBoxOptionOption<string>>) => {
    setSelected(selection);
    onSelect(selection[0]?.value);
  };

  return (
    <EuiFormRow
      label={objectFieldLabel}
      isInvalid={error !== undefined}
      error={error && getErrorMessage(error)}
      fullWidth
    >
      <EuiComboBox<string>
        async
        fullWidth
        isLoading={isLoading}
        isInvalid={error !== undefined}
        options={options}
        selectedOptions={selected}
        singleSelection={{ asPlainText: true }}
        onSearchChange={setSearch}
        onChange={select}
        onCreateOption={(objectId) => select([{ label: objectId, value: objectId }])}
        customOptionText={i18n.translate('xpack.changeHistoryInsights.explorer.useObjectId', {
          defaultMessage: 'Use {searchValuePlaceholder} as the object ID',
          values: { searchValuePlaceholder: '{searchValue}' },
        })}
        placeholder={i18n.translate('xpack.changeHistoryInsights.explorer.searchPlaceholder', {
          defaultMessage: 'Search by name or enter an ID',
        })}
        data-test-subj="changeHistoryInsightsObjectSearch"
      />
    </EuiFormRow>
  );
};

const ObjectIdInput = ({ onSelect }: ObjectPickerProps) => {
  const [draft, setDraft] = useState('');
  const objectId = draft.trim();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (objectId) {
      onSelect(objectId);
    }
  };

  return (
    <EuiForm component="form" onSubmit={submit} fullWidth>
      <EuiFlexGroup gutterSize="s" alignItems="flexEnd" responsive={false}>
        <EuiFlexItem>
          <EuiFormRow label={objectFieldLabel} fullWidth>
            <EuiFieldText
              fullWidth
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder={i18n.translate('xpack.changeHistoryInsights.explorer.idPlaceholder', {
                defaultMessage: 'Enter an object ID',
              })}
              data-test-subj="changeHistoryInsightsObjectIdInput"
            />
          </EuiFormRow>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButton
            type="submit"
            isDisabled={!objectId}
            data-test-subj="changeHistoryInsightsObjectIdSubmit"
          >
            {i18n.translate('xpack.changeHistoryInsights.explorer.showInsights', {
              defaultMessage: 'Show insights',
            })}
          </EuiButton>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiForm>
  );
};

const ProviderExplorer = ({
  http,
  providers,
}: {
  readonly http: HttpStart;
  readonly providers: readonly [ProviderSummary, ...ProviderSummary[]];
}) => {
  const [providerId, setProviderId] = useState(providers[0].id);
  const [objectId, setObjectId] = useState<string>();
  const provider = providers.find(({ id }) => id === providerId) ?? providers[0];
  const ObjectPicker = provider.supportsSearch ? ObjectSearch : ObjectIdInput;

  return (
    <>
      <EuiFlexGroup gutterSize="m" alignItems="flexEnd" wrap>
        <EuiFlexItem grow={false}>
          <EuiFormRow
            label={i18n.translate('xpack.changeHistoryInsights.explorer.providerLabel', {
              defaultMessage: 'Object type',
            })}
          >
            <EuiSelect
              value={provider.id}
              options={providers.map(({ id, label }) => ({
                value: id,
                text: label,
              }))}
              onChange={(event) => {
                setProviderId(event.target.value);
                setObjectId(undefined);
              }}
              data-test-subj="changeHistoryInsightsProviderSelect"
            />
          </EuiFormRow>
        </EuiFlexItem>
        <EuiFlexItem>
          <ObjectPicker key={provider.id} http={http} provider={provider} onSelect={setObjectId} />
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="l" />
      {objectId ? (
        <ChangeHistoryInsightsView http={http} providerId={provider.id} objectId={objectId} />
      ) : (
        <EuiEmptyPrompt
          iconType="magnify"
          titleSize="xs"
          title={
            <h2>
              {i18n.translate('xpack.changeHistoryInsights.explorer.pickObjectTitle', {
                defaultMessage: 'Pick an object',
              })}
            </h2>
          }
          body={
            <p>
              {i18n.translate('xpack.changeHistoryInsights.explorer.pickObjectBody', {
                defaultMessage: 'Choose an object to compare how it behaved during each version.',
              })}
            </p>
          }
          data-test-subj="changeHistoryInsightsPickObject"
        />
      )}
    </>
  );
};

const ProvidersContent = ({
  http,
  state,
}: {
  readonly http: HttpStart;
  readonly state: ProvidersState;
}) => {
  switch (state.status) {
    case 'loading':
      return <EuiSkeletonText lines={3} data-test-subj="changeHistoryInsightsProvidersLoading" />;
    case 'error':
      return (
        <KbnDangerCallout
          title={i18n.translate('xpack.changeHistoryInsights.explorer.providersError', {
            defaultMessage: 'Unable to load object types',
          })}
          text={<p>{getErrorMessage(state.error)}</p>}
          data-test-subj="changeHistoryInsightsProvidersError"
        />
      );
    case 'ready': {
      const [first, ...rest] = state.providers;
      if (!first) {
        return (
          <EuiEmptyPrompt
            iconType="lock"
            title={
              <h2>
                {i18n.translate('xpack.changeHistoryInsights.explorer.noProvidersTitle', {
                  defaultMessage: 'No insights available',
                })}
              </h2>
            }
            body={
              <p>
                {i18n.translate('xpack.changeHistoryInsights.explorer.noProvidersBody', {
                  defaultMessage:
                    'No object types support change history insights yet, or you lack the privileges to view them.',
                })}
              </p>
            }
            data-test-subj="changeHistoryInsightsNoProviders"
          />
        );
      }
      return <ProviderExplorer http={http} providers={[first, ...rest]} />;
    }
    default: {
      const unhandled: never = state;
      return unhandled;
    }
  }
};

export const ExplorerApp = ({ http }: ExplorerAppProps): JSX.Element => {
  const [state, setState] = useState<ProvidersState>({ status: 'loading' });

  useEffect(() => {
    const controller = new AbortController();
    fetchProviders(http, { signal: controller.signal })
      .then(({ providers }) => setState({ status: 'ready', providers }))
      .catch((error: Error) => {
        if (!controller.signal.aborted) {
          setState({ status: 'error', error });
        }
      });
    return () => controller.abort();
  }, [http]);

  return (
    <EuiPageTemplate restrictWidth={false}>
      <EuiPageTemplate.Header
        pageTitle={i18n.translate('xpack.changeHistoryInsights.explorer.title', {
          defaultMessage: 'Change History Insights',
        })}
        description={i18n.translate('xpack.changeHistoryInsights.explorer.description', {
          defaultMessage: 'Compare how an object behaved during each of its versions.',
        })}
      />
      <EuiPageTemplate.Section>
        <ProvidersContent http={http} state={state} />
      </EuiPageTemplate.Section>
    </EuiPageTemplate>
  );
};
