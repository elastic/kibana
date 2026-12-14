/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import {
  CRASH_NEW_LOOKBACK_DAYS,
  type CrashGroupKind,
} from '../../../../common/mobile/crash_groups';
import { MOBILE_MAX_CRASH_DELAY_HOURS } from '../../../../common/sessions';
import { ERROR_GROUPS_ROWS } from '../../../../common/top_rows';

/** The Crashes tab's wording for what it groups, from the list to the flyout's timeline. */
export interface CrashKindLabels {
  /** The tab. */
  loadError: string;
  empty: string;
  emptyBody: string;
  noMatches: string;
  partialAccess: string;
  /** The groups table. */
  title: string;
  subtitle: string;
  truncatedSubtitle: string;
  group: string;
  groupTooltip: string;
  usersTooltip: string;
  firstSeenTooltip: string;
  newInReleaseTooltip: string;
  /** The flyout. */
  flyoutLoadError: string;
  flyoutPartialAccess: string;
  noEvent: string;
  detailsTitle: string;
  /** EUI announces it as "Loading {detailsLabel}". */
  detailsLabel: string;
  stacktrace: string;
  noStacktrace: string;
  breakdowns: string;
  shareLabel: (value: string, share: string) => string;
  before: string;
  beforeSubtitle: string;
  noSession: string;
  noSessionTooltip: string;
  noEvents: string;
  /** The flyout's timeline. */
  timelineBadge: string;
  timelineCaption: string;
  timelineMoment: string;
}

const CRASH_LABELS: CrashKindLabels = {
  loadError: i18n.translate('xpack.digitalExperience.mobile.crashes.loadError', {
    defaultMessage: 'Could not load the crashes',
  }),
  empty: i18n.translate('xpack.digitalExperience.mobile.crashes.empty.title', {
    defaultMessage: 'No crashes',
  }),
  emptyBody: i18n.translate('xpack.digitalExperience.mobile.crashes.empty.body', {
    defaultMessage:
      'EDOT Android and EDOT iOS reported no crash for this application in the selected time range. A crash is sent when the app is opened again; one sent more than {hours} hours after it happened is not shown.',
    values: { hours: MOBILE_MAX_CRASH_DELAY_HOURS },
  }),
  noMatches: i18n.translate('xpack.digitalExperience.mobile.crashes.noMatches.body', {
    defaultMessage:
      'No crash of this application matches the selected environment and filters. Clear the filters, or try a wider time range.',
  }),
  partialAccess: i18n.translate('xpack.digitalExperience.mobile.crashes.partialAccess', {
    defaultMessage:
      "You can't read all of the mobile logs and traces indices, so crashes may be missing and the New badges may be wrong. Ask an administrator for read access to them.",
  }),
  title: i18n.translate('xpack.digitalExperience.mobile.crashes.table.title', {
    defaultMessage: 'Crash groups',
  }),
  subtitle: i18n.translate('xpack.digitalExperience.mobile.crashes.table.subtitle', {
    defaultMessage:
      'Crashes grouped by type and stack trace, line numbers and memory addresses aside, ranked by affected users so a device stuck in a crash loop does not lead. A crash sent more than {hours} hours after it happened is not counted.',
    values: { hours: MOBILE_MAX_CRASH_DELAY_HOURS },
  }),
  truncatedSubtitle: i18n.translate(
    'xpack.digitalExperience.mobile.crashes.table.truncatedSubtitle',
    {
      defaultMessage:
        'The {max} groups that affected the most users. Narrow the time range or filters to see the others. A crash sent more than {hours} hours after it happened is not counted.',
      values: { max: ERROR_GROUPS_ROWS, hours: MOBILE_MAX_CRASH_DELAY_HOURS },
    }
  ),
  group: i18n.translate('xpack.digitalExperience.mobile.crashes.table.crash', {
    defaultMessage: 'Crash',
  }),
  groupTooltip: i18n.translate('xpack.digitalExperience.mobile.crashes.table.crashTooltip', {
    defaultMessage:
      '"New in" marks a group only the newest release had in the {days, plural, one {# day} other {# days}} before the end of the time range, or in the whole range when it is longer. The environment and the OS filter apply to it; the other filters and the query do not. Groups with an unsymbolicated iOS crash report are never marked: its frames are addresses, which each build changes. Other iOS crashes, such as a SIGKILL without a report, can be.',
    values: { days: CRASH_NEW_LOOKBACK_DAYS },
  }),
  usersTooltip: i18n.translate('xpack.digitalExperience.mobile.crashes.table.usersTooltip', {
    defaultMessage: 'Installations of the app that crashed this way (app.installation.id).',
  }),
  firstSeenTooltip: i18n.translate(
    'xpack.digitalExperience.mobile.crashes.table.firstSeenTooltip',
    {
      defaultMessage:
        'The first crash of the group, looking back over the {days, plural, one {# day} other {# days}} sessions are kept, or the whole range when it is longer. The environment and the OS filter apply to it; the other filters and the query do not. Crashes without a session are not counted.',
      values: { days: CRASH_NEW_LOOKBACK_DAYS },
    }
  ),
  newInReleaseTooltip: i18n.translate(
    'xpack.digitalExperience.mobile.crashes.table.newInReleaseTooltip',
    {
      defaultMessage:
        'Only the newest release crashed this way, looking back over the {days, plural, one {# day} other {# days}} sessions are kept, or the whole range when it is longer: the release likely brought it. The environment and the OS filter apply to it; the other filters and the query do not. Crashes without a session are not counted.',
      values: { days: CRASH_NEW_LOOKBACK_DAYS },
    }
  ),
  flyoutLoadError: i18n.translate('xpack.digitalExperience.mobile.crashes.flyout.loadError', {
    defaultMessage: 'Could not load the crash',
  }),
  flyoutPartialAccess: i18n.translate(
    'xpack.digitalExperience.mobile.crashes.flyout.partialAccess',
    {
      defaultMessage:
        "You can't read all of the mobile logs and traces indices, so crashes and the session's requests and screens may be missing. Ask an administrator for read access to them.",
    }
  ),
  noEvent: i18n.translate('xpack.digitalExperience.mobile.crashes.flyout.noCrash', {
    defaultMessage: 'This crash group has no crash in the selected time range and filters',
  }),
  detailsTitle: i18n.translate('xpack.digitalExperience.mobile.crashes.flyout.crashDetailsTitle', {
    defaultMessage: 'Crash details',
  }),
  detailsLabel: i18n.translate('xpack.digitalExperience.mobile.crashes.flyout.details', {
    defaultMessage: 'crash details',
  }),
  stacktrace: i18n.translate('xpack.digitalExperience.mobile.crashes.flyout.stacktrace', {
    defaultMessage: 'Stack trace of the latest crash',
  }),
  noStacktrace: i18n.translate('xpack.digitalExperience.mobile.crashes.flyout.noStacktrace', {
    defaultMessage: 'This crash has no stack trace',
  }),
  breakdowns: i18n.translate('xpack.digitalExperience.mobile.crashes.flyout.breakdowns', {
    defaultMessage: 'Crashes by app version, OS and device',
  }),
  shareLabel: (value, share) =>
    i18n.translate('xpack.digitalExperience.mobile.crashes.flyout.shareLabel', {
      defaultMessage: '{value}: {share} of the crashes',
      values: { value, share },
    }),
  before: i18n.translate('xpack.digitalExperience.mobile.crashes.flyout.beforeCrash', {
    defaultMessage: 'Before the crash',
  }),
  beforeSubtitle: i18n.translate(
    'xpack.digitalExperience.mobile.crashes.flyout.beforeCrashSubtitle',
    {
      defaultMessage:
        "The latest crash's session: its last requests, screens, taps, warning and error logs, and handled errors before the crash.",
    }
  ),
  noSession: i18n.translate('xpack.digitalExperience.mobile.crashes.flyout.noSession', {
    defaultMessage: 'The SDK recorded no session for this crash',
  }),
  noSessionTooltip: i18n.translate(
    'xpack.digitalExperience.mobile.crashes.flyout.openSessionNoSession',
    { defaultMessage: 'The SDK recorded no session for this crash.' }
  ),
  noEvents: i18n.translate('xpack.digitalExperience.mobile.crashes.flyout.noEvents', {
    defaultMessage: 'No events of this session before the crash',
  }),
  timelineBadge: i18n.translate('xpack.digitalExperience.mobile.crashes.timeline.crash', {
    defaultMessage: 'Crash',
  }),
  timelineCaption: i18n.translate('xpack.digitalExperience.mobile.crashes.timeline.caption', {
    defaultMessage: 'Events before the crash',
  }),
  timelineMoment: i18n.translate('xpack.digitalExperience.mobile.crashes.timeline.crashMoment', {
    defaultMessage: 'At the crash',
  }),
};

const FREEZE_LABELS: CrashKindLabels = {
  loadError: i18n.translate('xpack.digitalExperience.mobile.freezes.loadError', {
    defaultMessage: 'Could not load the ANRs and hangs',
  }),
  empty: i18n.translate('xpack.digitalExperience.mobile.freezes.empty.title', {
    defaultMessage: 'No ANRs or hangs',
  }),
  emptyBody: i18n.translate('xpack.digitalExperience.mobile.freezes.empty.body', {
    defaultMessage:
      'EDOT Android and EDOT iOS reported no ANR or hang for this application in the selected time range.',
  }),
  noMatches: i18n.translate('xpack.digitalExperience.mobile.freezes.noMatches.body', {
    defaultMessage:
      'No ANR or hang of this application matches the selected environment and filters. Clear the filters, or try a wider time range.',
  }),
  partialAccess: i18n.translate('xpack.digitalExperience.mobile.freezes.partialAccess', {
    defaultMessage:
      "You can't read all of the mobile logs and traces indices, so ANRs and hangs may be missing and the New badges may be wrong. Ask an administrator for read access to them.",
  }),
  title: i18n.translate('xpack.digitalExperience.mobile.freezes.table.title', {
    defaultMessage: 'ANR and hang groups',
  }),
  subtitle: i18n.translate('xpack.digitalExperience.mobile.freezes.table.subtitle', {
    defaultMessage:
      "Android ANRs and iOS hangs grouped by type and the main thread's stack trace, line numbers and memory addresses aside, ranked by affected users.",
  }),
  truncatedSubtitle: i18n.translate(
    'xpack.digitalExperience.mobile.freezes.table.truncatedSubtitle',
    {
      defaultMessage:
        'The {max} groups that affected the most users. Narrow the time range or filters to see the others.',
      values: { max: ERROR_GROUPS_ROWS },
    }
  ),
  group: i18n.translate('xpack.digitalExperience.mobile.freezes.table.freeze', {
    defaultMessage: 'Freeze',
  }),
  groupTooltip: i18n.translate('xpack.digitalExperience.mobile.freezes.table.freezeTooltip', {
    defaultMessage:
      '"New in" marks a group only the newest release had in the {days, plural, one {# day} other {# days}} before the end of the time range, or in the whole range when it is longer. The environment and the OS filter apply to it; the other filters and the query do not.',
    values: { days: CRASH_NEW_LOOKBACK_DAYS },
  }),
  usersTooltip: i18n.translate('xpack.digitalExperience.mobile.freezes.table.usersTooltip', {
    defaultMessage: 'Installations of the app that froze this way (app.installation.id).',
  }),
  firstSeenTooltip: i18n.translate(
    'xpack.digitalExperience.mobile.freezes.table.firstSeenTooltip',
    {
      defaultMessage:
        'The first ANR or hang of the group, looking back over the {days, plural, one {# day} other {# days}} sessions are kept, or the whole range when it is longer. The environment and the OS filter apply to it; the other filters and the query do not. ANRs and hangs without a session are not counted.',
      values: { days: CRASH_NEW_LOOKBACK_DAYS },
    }
  ),
  newInReleaseTooltip: i18n.translate(
    'xpack.digitalExperience.mobile.freezes.table.newInReleaseTooltip',
    {
      defaultMessage:
        'Only the newest release froze this way, looking back over the {days, plural, one {# day} other {# days}} sessions are kept, or the whole range when it is longer: the release likely brought it. The environment and the OS filter apply to it; the other filters and the query do not. ANRs and hangs without a session are not counted.',
      values: { days: CRASH_NEW_LOOKBACK_DAYS },
    }
  ),
  flyoutLoadError: i18n.translate('xpack.digitalExperience.mobile.freezes.flyout.loadError', {
    defaultMessage: 'Could not load the ANR or hang',
  }),
  flyoutPartialAccess: i18n.translate(
    'xpack.digitalExperience.mobile.freezes.flyout.partialAccess',
    {
      defaultMessage:
        "You can't read all of the mobile logs and traces indices, so ANRs, hangs and the session's requests and screens may be missing. Ask an administrator for read access to them.",
    }
  ),
  noEvent: i18n.translate('xpack.digitalExperience.mobile.freezes.flyout.noFreeze', {
    defaultMessage: 'This group has no ANR or hang in the selected time range and filters',
  }),
  detailsTitle: i18n.translate('xpack.digitalExperience.mobile.freezes.flyout.detailsTitle', {
    defaultMessage: 'Freeze details',
  }),
  detailsLabel: i18n.translate('xpack.digitalExperience.mobile.freezes.flyout.details', {
    defaultMessage: 'freeze details',
  }),
  stacktrace: i18n.translate('xpack.digitalExperience.mobile.freezes.flyout.stacktrace', {
    defaultMessage: 'Main thread of the latest freeze',
  }),
  noStacktrace: i18n.translate('xpack.digitalExperience.mobile.freezes.flyout.noStacktrace', {
    defaultMessage: 'This freeze has no stack trace of its main thread',
  }),
  breakdowns: i18n.translate('xpack.digitalExperience.mobile.freezes.flyout.breakdowns', {
    defaultMessage: 'Freezes by app version, OS and device',
  }),
  shareLabel: (value, share) =>
    i18n.translate('xpack.digitalExperience.mobile.freezes.flyout.shareLabel', {
      defaultMessage: '{value}: {share} of the freezes',
      values: { value, share },
    }),
  before: i18n.translate('xpack.digitalExperience.mobile.freezes.flyout.beforeFreeze', {
    defaultMessage: 'Before the freeze',
  }),
  beforeSubtitle: i18n.translate(
    'xpack.digitalExperience.mobile.freezes.flyout.beforeFreezeSubtitle',
    {
      defaultMessage:
        "The latest freeze's session: its last requests, screens, taps, warning and error logs, and handled errors before the freeze.",
    }
  ),
  noSession: i18n.translate('xpack.digitalExperience.mobile.freezes.flyout.noSession', {
    defaultMessage: 'The SDK recorded no session for this freeze',
  }),
  noSessionTooltip: i18n.translate(
    'xpack.digitalExperience.mobile.freezes.flyout.openSessionNoSession',
    { defaultMessage: 'The SDK recorded no session for this freeze.' }
  ),
  noEvents: i18n.translate('xpack.digitalExperience.mobile.freezes.flyout.noEvents', {
    defaultMessage: 'No events of this session before the freeze',
  }),
  timelineBadge: i18n.translate('xpack.digitalExperience.mobile.freezes.timeline.freeze', {
    defaultMessage: 'Freeze',
  }),
  timelineCaption: i18n.translate('xpack.digitalExperience.mobile.freezes.timeline.caption', {
    defaultMessage: 'Events before the freeze',
  }),
  timelineMoment: i18n.translate('xpack.digitalExperience.mobile.freezes.timeline.freezeMoment', {
    defaultMessage: 'At the freeze',
  }),
};

/** The Crashes tab's wording per what it groups. */
export const CRASH_KIND_LABELS: Readonly<Record<CrashGroupKind, CrashKindLabels>> = {
  crashes: CRASH_LABELS,
  freezes: FREEZE_LABELS,
};
