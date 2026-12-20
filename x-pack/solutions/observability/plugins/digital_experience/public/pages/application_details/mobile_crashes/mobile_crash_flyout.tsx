/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiButton,
  EuiCodeBlock,
  EuiDescriptionList,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiSkeletonText,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import { KbnInfoCallout, KbnWarningCallout } from '@kbn/ui-callout';
import type { CrashGroupKind } from '../../../../common/mobile/crash_groups';
import { SESSIONS_MAX_SESSION_MS } from '../../../../common/sessions';
import type {
  MobileCrash,
  MobileCrashGroup,
  MobileCrashReplay,
} from '../../../../common/types/mobile';
import { LoadErrorPrompt } from '../../../components/load_error_prompt';
import {
  DIGITAL_EXPERIENCE_EBT_ACTIONS,
  MOBILE_CRASHES_EBT_ELEMENTS,
} from '../../../ebt_constants';
import { useDiscoverHref } from '../../../hooks/use_discover_href';
import { useFormatters } from '../../../hooks/use_formatters';
import {
  EVENTS_LABEL,
  LAST_SEEN_LABEL,
  UNKNOWN_ERROR_TYPE_LABEL,
  USERS_LABEL,
  newInReleaseLabel,
} from '../../../labels';
import { mobileSessionDiscoverEsql } from '../../../../common/mobile/discover';
import { SessionReplay } from '../../session_detail/components/session_replay';
import { sessionTimeRange } from '../../session_detail/utils/session_discover';
import { formatDurationMs } from '../../../utils/format_duration';
import { CrashBreakdowns } from './crash_breakdowns';
import { CRASH_KIND_LABELS, type CrashKindLabels } from './crash_kind_labels';
import { CrashTimeline } from './crash_timeline';
import { useMobileCrashGroup } from './use_mobile_crash_group';

/** Room for the breakdowns side by side and the timeline's columns. */
const MIN_FLYOUT_WIDTH = 480;

/** Lead-in before the crash timestamp so the viewer sees the actions leading up to it. */
const REPLAY_LEAD_IN_MS = 5_000;

const RELEASE_LABEL = i18n.translate('xpack.digitalExperience.mobile.crashes.flyout.release', {
  defaultMessage: 'App version',
});

const OS_VERSION_LABEL = i18n.translate('xpack.digitalExperience.mobile.crashes.flyout.osVersion', {
  defaultMessage: 'OS version',
});

const DEVICE_LABEL = i18n.translate('xpack.digitalExperience.mobile.crashes.flyout.device', {
  defaultMessage: 'Device',
});

const OPEN_SESSION_LABEL = i18n.translate(
  'xpack.digitalExperience.mobile.crashes.flyout.openSession',
  { defaultMessage: 'Open session in Discover' }
);

const OPEN_SESSION_NO_DISCOVER = i18n.translate(
  'xpack.digitalExperience.mobile.crashes.flyout.openSessionNoDiscover',
  { defaultMessage: 'Opening a session needs access to Discover.' }
);

const DURATION_LABEL = i18n.translate('xpack.digitalExperience.mobile.freezes.flyout.duration', {
  defaultMessage: 'Duration',
});

const THRESHOLD_LABEL = i18n.translate('xpack.digitalExperience.mobile.freezes.flyout.threshold', {
  defaultMessage: 'Threshold',
});

const FATAL_LABEL = i18n.translate('xpack.digitalExperience.mobile.freezes.flyout.fatal', {
  defaultMessage: 'Killed the app',
});

const FATAL_YES = i18n.translate('xpack.digitalExperience.mobile.freezes.flyout.fatalYes', {
  defaultMessage: 'Yes',
});

const FATAL_NO = i18n.translate('xpack.digitalExperience.mobile.freezes.flyout.fatalNo', {
  defaultMessage: 'No',
});

const fatalLabel = (fatal: boolean | null): string | null => {
  if (fatal === null) {
    return null;
  }
  return fatal ? FATAL_YES : FATAL_NO;
};

function SectionTitle({ title }: { title: string }) {
  return (
    <EuiTitle size="xs">
      <h3>{title}</h3>
    </EuiTitle>
  );
}

/**
 * The latest crash's session in Discover: its events from the longest a session lasts before the
 * crash up to when the crash was sent, so a crash EDOT iOS sent on the next launch is in it too.
 * The session page of #72 replaces it.
 */
function OpenSessionButton({
  serviceName,
  crash,
  noSessionTooltip,
}: {
  serviceName: string;
  crash: MobileCrash;
  noSessionTooltip: string;
}) {
  const { sessionId, time, reportedAt } = crash;
  const esql = useMemo(
    () => (sessionId ? mobileSessionDiscoverEsql({ serviceName, sessionId }) : undefined),
    [serviceName, sessionId]
  );
  const timeRange = useMemo(
    () =>
      sessionTimeRange({
        startTime: new Date(Date.parse(time) - SESSIONS_MAX_SESSION_MS).toISOString(),
        endTime: Date.parse(reportedAt) > Date.parse(time) ? reportedAt : time,
      }),
    [time, reportedAt]
  );
  const href = useDiscoverHref(esql, timeRange);
  const noHrefReason = href ? undefined : OPEN_SESSION_NO_DISCOVER;
  const disabledReason = sessionId ? noHrefReason : noSessionTooltip;
  const button = (
    <EuiButton
      size="s"
      iconType="discoverApp"
      href={href}
      isDisabled={disabledReason !== undefined}
      data-test-subj="digitalExperienceMobileCrashOpenSession"
      {...getEbtProps({
        action: DIGITAL_EXPERIENCE_EBT_ACTIONS.OPEN_IN_DISCOVER,
        element: MOBILE_CRASHES_EBT_ELEMENTS.OPEN_SESSION,
      })}
    >
      {OPEN_SESSION_LABEL}
    </EuiButton>
  );
  return disabledReason ? <EuiToolTip content={disabledReason}>{button}</EuiToolTip> : button;
}

function MobileCrashReplayToggle({
  serviceName,
  sessionId,
  crashTime,
  replay,
  markerLabel,
}: {
  serviceName: string;
  sessionId: string;
  crashTime: string;
  replay: MobileCrashReplay;
  markerLabel: string;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <>
      <EuiButton
        size="s"
        iconType={expanded ? 'chevronSingleUp' : 'play'}
        aria-expanded={expanded}
        onClick={() => setExpanded((open) => !open)}
        data-test-subj="digitalExperienceMobileCrashReplayToggle"
        {...getEbtProps({
          action: expanded
            ? DIGITAL_EXPERIENCE_EBT_ACTIONS.HIDE_REPLAY
            : DIGITAL_EXPERIENCE_EBT_ACTIONS.PLAY_REPLAY,
          element: MOBILE_CRASHES_EBT_ELEMENTS.REPLAY,
        })}
      >
        {expanded
          ? i18n.translate('xpack.digitalExperience.mobile.crashes.flyout.hideReplay', {
              defaultMessage: 'Hide session replay',
            })
          : i18n.translate('xpack.digitalExperience.mobile.crashes.flyout.showReplay', {
              defaultMessage: 'Show session replay',
            })}
      </EuiButton>
      {expanded && (
        <>
          <EuiSpacer size="s" />
          <SessionReplay
            serviceName={serviceName}
            sessionId={sessionId}
            cluster={replay.cluster}
            initialOffsetMs={Math.max(0, replay.offsetMs - REPLAY_LEAD_IN_MS)}
            markers={[
              {
                id: 'mobile-crash',
                kind: 'error',
                timestamp: Date.parse(crashTime),
                label: markerLabel,
              },
            ]}
          />
        </>
      )}
    </>
  );
}

/**
 * Where the latest crash happened: its release, OS version and device, and a freeze's duration,
 * threshold and whether it killed the app, those it has.
 */
function LatestCrashContext({
  release,
  osVersion,
  deviceModel,
  durationMs,
  thresholdMs,
  fatal,
}: MobileCrash) {
  const items = [
    { title: RELEASE_LABEL, value: release },
    { title: OS_VERSION_LABEL, value: osVersion },
    { title: DEVICE_LABEL, value: deviceModel },
    { title: DURATION_LABEL, value: durationMs === null ? null : formatDurationMs(durationMs) },
    { title: THRESHOLD_LABEL, value: thresholdMs === null ? null : formatDurationMs(thresholdMs) },
    { title: FATAL_LABEL, value: fatalLabel(fatal) },
  ].flatMap(({ title, value }) => (value ? [{ title, description: value }] : []));
  if (items.length === 0) {
    return null;
  }
  return (
    <>
      <EuiDescriptionList
        type="inline"
        compressed
        listItems={items}
        data-test-subj="digitalExperienceMobileCrashContext"
      />
      <EuiSpacer size="s" />
    </>
  );
}

/**
 * The latest crash's stack trace, or a note when it has none. The header shows the type and
 * message already, and a JVM stack trace starts with them.
 */
function CrashStacktrace({
  stacktrace,
  noStacktrace,
}: Pick<MobileCrash, 'stacktrace'> & Pick<CrashKindLabels, 'noStacktrace'>) {
  if (!stacktrace) {
    return <KbnInfoCallout size="s" title={noStacktrace} />;
  }
  // The code block alone: `PlaintextStacktrace` would add an empty heading without its title.
  return (
    <EuiCodeBlock isCopyable data-test-subj="digitalExperienceMobileCrashStacktrace">
      {stacktrace}
    </EuiCodeBlock>
  );
}

/**
 * One crash or freeze group: its counts, the latest event's stack trace (and a freeze's duration
 * and whether it was fatal), the events by app version, OS version and device model, and what the
 * latest event's session did before it.
 */
export function MobileCrashFlyout({
  serviceName,
  fingerprint,
  group,
  kind = 'crashes',
  onClose,
}: {
  serviceName: string;
  fingerprint: string;
  /** The group as the table lists it; missing when a link opens a group the list doesn't have. */
  group: MobileCrashGroup | undefined;
  kind?: CrashGroupKind;
  onClose: () => void;
}) {
  const { formatNumber, formatDate } = useFormatters();
  const titleId = useGeneratedHtmlId({ prefix: 'digitalExperienceMobileCrashFlyoutTitle' });
  const labels = CRASH_KIND_LABELS[kind];
  const { detail, error, refresh } = useMobileCrashGroup(serviceName, fingerprint, kind);
  const latestCrash = detail?.latestCrash ?? null;
  // Once loaded, the header names the crash the body shows, without mixing in the group's fields.
  // A neutral title until there is a crash to name, so a link to a missing group doesn't look like
  // a crash without a type.
  const { title, message } = latestCrash
    ? { title: latestCrash.type ?? UNKNOWN_ERROR_TYPE_LABEL, message: latestCrash.message }
    : group
      ? { title: group.type ?? UNKNOWN_ERROR_TYPE_LABEL, message: group.message }
      : { title: labels.detailsTitle, message: null };
  const counts = group
    ? [
        { title: USERS_LABEL, description: formatNumber(group.users) },
        { title: EVENTS_LABEL, description: formatNumber(group.events) },
        { title: LAST_SEEN_LABEL, description: formatDate(group.lastSeen.time) },
      ]
    : [];

  const renderBody = () => {
    if (error) {
      return (
        <LoadErrorPrompt
          data-test-subj="digitalExperienceMobileCrashError"
          retryDataTestSubj="digitalExperienceMobileCrashRetry"
          retryEbtElement={MOBILE_CRASHES_EBT_ELEMENTS.RETRY}
          title={labels.flyoutLoadError}
          error={error}
          onRetry={refresh}
        />
      );
    }
    if (!detail) {
      return <EuiSkeletonText lines={8} isLoading contentAriaLabel={labels.detailsLabel} />;
    }
    // Before the empty state too: a crash the user can't read looks like no crash.
    const partialAccess = detail.isPartial && (
      <>
        <KbnWarningCallout
          data-test-subj="digitalExperienceMobileCrashPartialAccess"
          size="s"
          title={labels.flyoutPartialAccess}
        />
        <EuiSpacer size="m" />
      </>
    );
    if (!latestCrash) {
      return (
        <>
          {partialAccess}
          <KbnInfoCallout size="s" title={labels.noEvent} />
        </>
      );
    }
    return (
      <>
        {partialAccess}
        <OpenSessionButton
          serviceName={serviceName}
          crash={latestCrash}
          noSessionTooltip={labels.noSessionTooltip}
        />
        {detail.replay && latestCrash.sessionId && (
          <>
            <EuiSpacer size="m" />
            <MobileCrashReplayToggle
              key={JSON.stringify([
                serviceName,
                latestCrash.sessionId,
                detail.replay.cluster,
                latestCrash.time,
              ])}
              serviceName={serviceName}
              sessionId={latestCrash.sessionId}
              crashTime={latestCrash.time}
              replay={detail.replay}
              markerLabel={title}
            />
          </>
        )}
        <EuiSpacer size="l" />
        <SectionTitle title={labels.stacktrace} />
        <EuiSpacer size="s" />
        <LatestCrashContext {...latestCrash} />
        <CrashStacktrace stacktrace={latestCrash.stacktrace} noStacktrace={labels.noStacktrace} />
        <EuiSpacer size="l" />
        <SectionTitle title={labels.breakdowns} />
        <EuiSpacer size="s" />
        <CrashBreakdowns detail={detail} kind={kind} />
        <EuiSpacer size="l" />
        <SectionTitle title={labels.before} />
        <EuiText size="xs" color="subdued">
          {labels.beforeSubtitle}
        </EuiText>
        <EuiSpacer size="s" />
        {!latestCrash.sessionId ? (
          <KbnInfoCallout size="s" title={labels.noSession} />
        ) : detail.beforeCrash.length === 0 ? (
          <KbnInfoCallout size="s" title={labels.noEvents} />
        ) : (
          <CrashTimeline events={detail.beforeCrash} crash={latestCrash} kind={kind} />
        )}
      </>
    );
  };

  return (
    <EuiFlyout
      onClose={onClose}
      size="l"
      resizable
      minWidth={MIN_FLYOUT_WIDTH}
      aria-labelledby={titleId}
      data-test-subj="digitalExperienceMobileCrashFlyout"
    >
      <EuiFlyoutHeader hasBorder>
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
          <EuiFlexItem grow={false} css={{ minWidth: 0, wordBreak: 'break-word' }}>
            <EuiTitle size="s">
              <h2 id={titleId}>{title}</h2>
            </EuiTitle>
          </EuiFlexItem>
          {group?.newInRelease && (
            <EuiFlexItem grow={false}>
              <EuiBadge color="warning">{newInReleaseLabel(group.newInRelease)}</EuiBadge>
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
        {message && (
          <EuiText size="s" color="subdued" data-test-subj="digitalExperienceMobileCrashMessage">
            {message}
          </EuiText>
        )}
        {counts.length > 0 && (
          <>
            <EuiSpacer size="s" />
            <EuiDescriptionList type="inline" compressed listItems={counts} />
          </>
        )}
      </EuiFlyoutHeader>
      <EuiFlyoutBody>{renderBody()}</EuiFlyoutBody>
    </EuiFlyout>
  );
}
