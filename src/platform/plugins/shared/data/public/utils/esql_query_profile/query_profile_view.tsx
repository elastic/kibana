/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  EuiButtonEmpty,
  EuiComboBox,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingSpinner,
  EuiSpacer,
  EuiTab,
  EuiTabs,
  EuiText,
  useGeneratedHtmlId,
} from '@elastic/eui';
import type { EuiComboBoxOptionOption } from '@elastic/eui';
import type { ApplicationStart, HttpStart } from '@kbn/core/public';
import { getConnectorsUrl, readRequestErrorMessage } from '@kbn/esql-utils';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/public';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import type { Adapters, Request } from '@kbn/inspector-plugin/public';
import type { ISearchStart } from '../../search';
import type { QueryProfileView as QueryProfileViewModel } from './profile/types';
import { ByCommandTab, computeCommandHeat, hasCommandBreakdown } from './by_command/by_command_tab';
import type { EditorTarget } from './by_command/by_command_tab';
import { buildQueryProfileHeat } from './by_command/query_profile_heat';
import {
  clearQueryProfileHeat,
  setQueryProfileHeat,
  useQueryProfileHeat,
} from './by_command/query_profile_heat_store';
import type { QueryHeat } from './by_command/map_operators_to_commands';
import { listEsqlInspectorRequests } from './esql_inspector_requests';
import { loadEsqlQueryProfile } from './profile/load_esql_query_profile';
import { JsonTab } from './json/json_tab';
import { ProfileSummary } from './profile_summary';
import { readRequestQuery } from './shared/json_helpers';
import { FasterQuerySuggestion } from './suggestion/faster_query_suggestion';
import { useHasEnterpriseLicense } from './suggestion/use_has_enterprise_license';
import { TimelineTab } from './timeline/timeline_tab';

type TabId = 'timeline' | 'byCommand' | 'json';

/** The query of a logged request, or nothing when it has none or an empty one. */
const readQuery = (request: Request | undefined): string | undefined =>
  readRequestQuery(request?.json) || undefined;

const completedRequestTime = (request: Request | undefined): string | undefined => {
  const value = request?.stats?.queryTime?.value;
  return typeof value === 'string' && value.length > 0 ? value : undefined;
};

const useEsqlRequests = (adapters: Adapters): Request[] => {
  const [requests, setRequests] = useState(() => listEsqlInspectorRequests(adapters));

  useEffect(() => {
    const adapter = adapters.requests;
    if (!adapter) {
      setRequests([]);
      return;
    }

    const refresh = () => setRequests(listEsqlInspectorRequests(adapters));
    refresh();
    adapter.on('change', refresh);
    return () => {
      adapter.off('change', refresh);
    };
  }, [adapters]);

  return requests;
};

/** A loaded profile, or the reason it failed, with the run it belongs to and the request it profiled. */
interface LoadedProfile {
  runKey: string;
  request: Request;
  view?: QueryProfileViewModel;
  error?: string;
}

/**
 * Profiles the request when a run is asked for: when the view opens, when another request is picked
 * and when the user profiles again, all of which change `runKey`. The panel being inspected can
 * fetch again by itself, as with auto-refresh, and that logs a new request. It must not send
 * another profiled run to the cluster, nor replace the profile that is being read.
 */
const useQueryProfile = (
  search: Pick<ISearchStart, 'esql'>,
  request: Request | undefined,
  runKey: string,
  /** Whether the results of the run are kept, for the AI suggestion to compare them. */
  keepResults: boolean
): {
  view?: QueryProfileViewModel;
  error?: string;
  /** The request that the profile on show was taken for. */
  profiledRequest?: Request;
  loading: boolean;
} => {
  const [loaded, setLoaded] = useState<LoadedProfile | undefined>();
  const latestRequest = useRef(request);
  latestRequest.current = request;
  // Whether the suggestion can be offered is known a moment after the view opens, and the profile
  // starts at once, so this is read when the response arrives.
  const latestKeepResults = useRef(keepResults);
  latestKeepResults.current = keepResults;
  // Once a request was logged this stays true. A refetch of the inspected panel empties the adapter
  // for a moment, and that must not cancel the run that is going on, nor start another one.
  const [hasSeenRequest, setHasSeenRequest] = useState(Boolean(request?.json));
  const hasRequest = Boolean(request?.json);
  useEffect(() => {
    if (hasRequest) {
      setHasSeenRequest(true);
    }
  }, [hasRequest]);

  useEffect(() => {
    const target = latestRequest.current;
    const requestJson = target?.json;
    if (!hasSeenRequest || !target || !requestJson) {
      return;
    }

    const controller = new AbortController();
    loadEsqlQueryProfile({
      search,
      requestJson,
      abortSignal: controller.signal,
      keepResults: () => latestKeepResults.current,
    })
      .then((view) => {
        if (!controller.signal.aborted) {
          setLoaded({ runKey, request: target, view });
        }
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        setLoaded({
          runKey,
          request: target,
          error: readRequestErrorMessage(
            caught,
            i18n.translate('data.inspector.queryProfile.unknownErrorMessage', {
              defaultMessage: 'The query profile failed.',
            })
          ),
        });
      });

    return () => {
      controller.abort();
    };
  }, [hasSeenRequest, runKey, search]);

  // What was loaded for another run is not shown, not even for a moment.
  const current = loaded?.runKey === runKey ? loaded : undefined;
  return {
    view: current?.view,
    error: current?.error,
    profiledRequest: current?.request,
    loading: hasSeenRequest && loaded?.runKey !== runKey,
  };
};

const RequestPicker = ({
  requests,
  selected,
  onSelect,
}: {
  requests: Request[];
  selected: Request;
  onSelect: (request: Request) => void;
}) => {
  const requestLabel = i18n.translate('data.inspector.queryProfile.requestLabel', {
    defaultMessage: 'Request',
  });
  const options = requests.map((request) => ({ label: request.name, value: request.id }));

  return (
    <EuiComboBox
      aria-label={requestLabel}
      data-test-subj="esqlQueryProfileRequest"
      fullWidth
      isClearable={false}
      options={options}
      prepend={requestLabel}
      selectedOptions={[{ label: selected.name, value: selected.id }]}
      singleSelection={{ asPlainText: true }}
      onChange={(selectedOptions: Array<EuiComboBoxOptionOption<string>>) => {
        const next = requests.find((request) => request.id === selectedOptions[0]?.value);
        if (next) {
          onSelect(next);
        }
      }}
    />
  );
};

const ProfileLoading = () => (
  <EuiFlexGroup alignItems="center" gutterSize="s" data-test-subj="esqlQueryProfileLoading">
    <EuiFlexItem grow={false}>
      <EuiLoadingSpinner size="m" />
    </EuiFlexItem>
    <EuiFlexItem>
      <EuiText size="s">
        <FormattedMessage
          id="data.inspector.queryProfile.loadingDescription"
          defaultMessage="Running the query with profiling."
        />
      </EuiText>
    </EuiFlexItem>
  </EuiFlexGroup>
);

/** The timeline and by-command tabs, or a note when the profile has nothing to show in them. */
const ProfileDetails = ({
  view,
  heat,
  activeTab,
  showByCommand,
  requestId,
  editor,
  onTabChange,
}: {
  view: QueryProfileViewModel;
  heat?: QueryHeat;
  activeTab: TabId;
  showByCommand: boolean;
  requestId?: string;
  /** The editor, when it has the profiled query, so the shares can be shown on it. */
  editor?: EditorTarget;
  onTabChange: (tab: TabId) => void;
}) => {
  // The tabs share one panel, which shows the tab that is open and is named after it.
  const panelId = useGeneratedHtmlId({ prefix: 'esqlQueryProfilePanel' });
  const tabId = (tab: TabId) => `${panelId}-${tab}`;

  return (
    <>
      <EuiSpacer size="m" />
      {view.hasTimeline || showByCommand ? null : (
        <>
          <EuiText size="s" color="subdued">
            <p>
              <FormattedMessage
                id="data.inspector.queryProfile.noTimelineDescription"
                defaultMessage="This profile did not include timing for individual drivers."
              />
            </p>
          </EuiText>
          <EuiSpacer size="m" />
        </>
      )}
      <EuiTabs size="s" bottomBorder>
        {view.hasTimeline ? (
          <EuiTab
            id={tabId('timeline')}
            aria-controls={panelId}
            isSelected={activeTab === 'timeline'}
            onClick={() => onTabChange('timeline')}
            data-test-subj="esqlQueryProfileTimelineTab"
          >
            {i18n.translate('data.inspector.queryProfile.timelineTabLabel', {
              defaultMessage: 'Timeline',
            })}
          </EuiTab>
        ) : null}
        {showByCommand ? (
          <EuiTab
            id={tabId('byCommand')}
            aria-controls={panelId}
            isSelected={activeTab === 'byCommand'}
            onClick={() => onTabChange('byCommand')}
            data-test-subj="esqlQueryProfileByCommandTab"
          >
            {i18n.translate('data.inspector.queryProfile.byCommandTabLabel', {
              defaultMessage: 'By command',
            })}
          </EuiTab>
        ) : null}
        <EuiTab
          id={tabId('json')}
          aria-controls={panelId}
          isSelected={activeTab === 'json'}
          onClick={() => onTabChange('json')}
          data-test-subj="esqlQueryProfileJsonTab"
        >
          {i18n.translate('data.inspector.queryProfile.jsonTabLabel', {
            defaultMessage: 'JSON',
          })}
        </EuiTab>
      </EuiTabs>
      <EuiSpacer size="m" />
      <div role="tabpanel" id={panelId} aria-labelledby={tabId(activeTab)}>
        {activeTab === 'json' ? (
          <JsonTab profile={view.rawProfile} />
        ) : activeTab === 'byCommand' && heat ? (
          <ByCommandTab heat={heat} editor={editor} />
        ) : view.hasTimeline ? (
          <TimelineTab key={requestId} view={view} />
        ) : null}
      </div>
    </>
  );
};

/** Re-runs a logged ES|QL request with profiling and shows where the time went. */
export const QueryProfileView = ({
  adapters,
  search,
  http,
  licensing,
  application,
  editorQuery,
  editorId,
}: {
  adapters: Adapters;
  search: Pick<ISearchStart, 'esql'>;
  /** Needed for the AI suggestion. Without it the suggestion is not offered. */
  http?: Pick<HttpStart, 'post'>;
  /** Needed to know whether the license allows the AI suggestion. */
  licensing?: LicensingPluginStart;
  /** Needed to link to the place where an AI connector is set up. */
  application?: Pick<ApplicationStart, 'capabilities' | 'getUrlForApp'>;
  /**
   * The query in the editor, when the host has one. The shares of the commands can only be shown on
   * it, and only while it is the query that was profiled.
   */
  editorQuery?: string;
  /** Names that editor, such as a Discover tab, so that shares are only ever shown on that one. */
  editorId?: string;
}) => {
  const hasEnterpriseLicense = useHasEnterpriseLicense(licensing);
  const requests = useEsqlRequests(adapters);
  // A refetch logs the requests again with new ids but the same names, so the pick is kept by both.
  const [picked, setPicked] = useState<{ id: string; name: string } | undefined>();
  const selected = useMemo(
    () =>
      requests.find((request) => request.id === picked?.id) ??
      requests.find((request) => request.name === picked?.name) ??
      requests[0],
    [requests, picked]
  );
  const [reloadKey, setReloadKey] = useState(0);
  const [tab, setTab] = useState<TabId>('timeline');
  const { view, error, profiledRequest, loading } = useQueryProfile(
    search,
    selected,
    `${picked?.id ?? ''}:${reloadKey}`,
    Boolean(http) && hasEnterpriseLicense
  );
  // The request that was profiled can still be pending when the profile starts, so its time is read
  // from the latest copy of it while it is logged, and from the one taken once it is not.
  const completedTime = completedRequestTime(
    requests.find((request) => request.json === profiledRequest?.json) ?? profiledRequest
  );
  // The inspected panel fetched again since the profile was taken, or its request is gone.
  const hasRequestChanged = Boolean(profiledRequest && selected?.json !== profiledRequest.json);
  // The commands have to be those of the query that was profiled, which can differ from the selected one.
  const query = readQuery(profiledRequest);
  // The shares can only go on an editor that has the query, and only from a profile of the request
  // that is inspected now: a request that changed has other numbers, such as for a new time range.
  const editor = useMemo<EditorTarget | undefined>(
    () =>
      !hasRequestChanged &&
      editorId !== undefined &&
      editorQuery !== undefined &&
      query !== undefined &&
      editorQuery.trim() === query.trim()
        ? { id: editorId, query }
        : undefined,
    [hasRequestChanged, editorId, editorQuery, query]
  );
  const heat = useMemo(
    () => (view && query ? computeCommandHeat(view, query) : undefined),
    [view, query]
  );
  // The shares on the editor are those of the profile of this query. A profile taken again replaces
  // them, whichever tab is open, so the editor never keeps the numbers of an older run. And once the
  // inspected request has changed, the profile is of an older request, so its shares are taken off.
  const shownQuery = useQueryProfileHeat(editorId)?.query;
  useEffect(() => {
    if (editorId === undefined || query === undefined || shownQuery !== query) {
      return;
    }
    if (hasRequestChanged) {
      clearQueryProfileHeat(editorId);
    } else if (editor && heat) {
      setQueryProfileHeat(editorId, buildQueryProfileHeat(heat, editor.query));
    }
  }, [editorId, editor, heat, hasRequestChanged, query, shownQuery]);
  const showByCommand = hasCommandBreakdown(heat);
  // The JSON is the only tab left when the profile has neither a timeline nor a breakdown.
  const hasOnlyJson = Boolean(view) && !view?.hasTimeline && !showByCommand;
  const activeTab: TabId =
    tab === 'json' || hasOnlyJson
      ? 'json'
      : showByCommand && (tab === 'byCommand' || !view?.hasTimeline)
        ? 'byCommand'
        : 'timeline';

  return (
    <div data-test-subj="esqlQueryProfile">
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
        <EuiFlexItem>
          <EuiText size="xs" color="subdued" data-test-subj="esqlQueryProfileIntro">
            <p>
              {completedTime
                ? i18n.translate('data.inspector.queryProfile.introWithTimeDescription', {
                    defaultMessage:
                      'Profiled re-run of the request. The original took {time} and is unchanged.',
                    values: { time: completedTime },
                  })
                : i18n.translate('data.inspector.queryProfile.introDescription', {
                    defaultMessage:
                      'Profiled re-run of the selected request. The original is unchanged.',
                  })}
            </p>
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty
            size="xs"
            iconType="refresh"
            isDisabled={loading || !selected?.json}
            onClick={() => setReloadKey((key) => key + 1)}
            data-test-subj="esqlQueryProfileRunAgain"
          >
            <FormattedMessage
              id="data.inspector.queryProfile.profileAgainButtonLabel"
              defaultMessage="Profile again"
            />
          </EuiButtonEmpty>
        </EuiFlexItem>
      </EuiFlexGroup>
      {hasRequestChanged ? (
        <>
          <EuiSpacer size="xs" />
          <EuiText size="xs" color="subdued" data-test-subj="esqlQueryProfileRequestChanged">
            <p>
              {selected?.json ? (
                <FormattedMessage
                  id="data.inspector.queryProfile.requestChangedDescription"
                  defaultMessage="The request has changed since this profile was taken. Profile again to see the new one."
                />
              ) : (
                <FormattedMessage
                  id="data.inspector.queryProfile.requestGoneDescription"
                  defaultMessage="The request is no longer available. This is the last profile that was taken."
                />
              )}
            </p>
          </EuiText>
        </>
      ) : null}
      {requests.length > 1 && selected ? (
        <>
          <EuiSpacer size="s" />
          <RequestPicker
            requests={requests}
            selected={selected}
            onSelect={(request) => setPicked({ id: request.id, name: request.name })}
          />
        </>
      ) : null}
      <EuiSpacer size="m" />
      {error ? (
        <KbnDangerCallout
          announceOnMount
          title={i18n.translate('data.inspector.queryProfile.profileFailedTitle', {
            defaultMessage: 'Unable to profile this query',
          })}
          text={<p>{error}</p>}
        />
      ) : view ? (
        <>
          <ProfileSummary view={view} />
          {http && hasEnterpriseLicense && profiledRequest?.json && query ? (
            <>
              <EuiSpacer size="m" />
              <FasterQuerySuggestion
                http={http}
                search={search}
                requestJson={profiledRequest.json}
                originalQuery={query}
                originalView={view}
                connectorsUrl={application ? getConnectorsUrl(application) : undefined}
              />
            </>
          ) : null}
          <ProfileDetails
            view={view}
            heat={heat}
            activeTab={activeTab}
            showByCommand={showByCommand}
            requestId={profiledRequest?.id}
            editor={editor}
            onTabChange={setTab}
          />
        </>
      ) : !selected?.json && !loading ? (
        <EuiText size="s" color="subdued" data-test-subj="esqlQueryProfileNoRequest">
          <p>
            <FormattedMessage
              id="data.inspector.queryProfile.noRequestDescription"
              defaultMessage="There is no ES|QL request to profile."
            />
          </p>
        </EuiText>
      ) : (
        <ProfileLoading />
      )}
    </div>
  );
};
