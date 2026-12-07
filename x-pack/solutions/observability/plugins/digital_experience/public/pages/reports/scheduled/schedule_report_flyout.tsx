/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useMemo, useState } from 'react';
import type { EuiComboBoxOptionOption } from '@elastic/eui';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiComboBox,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiForm,
  EuiFormRow,
  EuiHorizontalRule,
  EuiSelect,
  EuiSpacer,
  EuiSwitch,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { getEnvironmentLabel } from '@kbn/apm-types';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { KbnDangerCallout, KbnWarningCallout } from '@kbn/ui-callout';
import { OVERVIEW_FILTER_LABELS } from '../../../../common/describe_overview_filters';
import {
  FILTER_VALUE_CAP,
  toggleFilterValue,
  type FilterValue,
} from '../../../../common/filter_values';
import { translateKuery } from '../../../../common/kuery';
import {
  OVERVIEW_FILTER_MAX_LENGTHS,
  OVERVIEW_FILTER_NAMES,
  OVERVIEW_KUERY_MAX_LENGTH,
  type OverviewFilterName,
  type OverviewFilterOptions,
  type OverviewFilters,
} from '../../../../common/overview_filters';
import {
  encodeOverviewFilters,
  overviewFiltersParamIssue,
  readOverviewFilters,
} from '../../../../common/overview_filters_param';
import {
  DEFAULT_REPORT_LOOKBACK_DAYS,
  MAX_REPORT_RECIPIENTS,
  MAX_SCHEDULED_REPORT_NAME_LENGTH,
  REPORT_DELIVERY_CHANNELS,
  REPORT_FREQUENCIES,
  REPORT_TYPES,
  REPORT_WEEKDAYS,
  SCHEDULED_REPORTS_CREATE_ENDPOINT,
  SCHEDULED_REPORT_UPDATE_ENDPOINT,
  SLACK_API_CONNECTOR_TYPE_ID,
  isSlackChannelAllowed,
  isSlackChannelId,
  isSlackChannelName,
  type DeliveryChannelConnectors,
  type DeliveryConnectorOption,
  type ReportDeliveryChannel,
  type ReportFrequency,
  type ReportType,
  type ReportWeekday,
  type ScheduledReport,
  type ScheduledReportInput,
} from '../../../../common/types/scheduled_reports';
import { MAX_ENVIRONMENT_LENGTH } from '../../../../common/filter_lengths';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, REPORTS_EBT_ELEMENTS } from '../../../ebt_constants';
import { useApiClient } from '../../../hooks/use_api_client';
import { useFormatters } from '../../../hooks/use_formatters';
import { useKibanaServices } from '../../../hooks/use_kibana_services';
import { httpErrorMessage } from '../../../utils/http_error_message';
import { FILTER_NOTES } from '../../application_details/otel_overview/components/overview_filter_labels';
import { OverviewFilterPills } from '../../application_details/otel_overview/components/overview_filters';
import {
  DEFAULT_LOOKBACK_BY_FREQUENCY,
  FREQUENCY_LABELS,
  REPORT_TYPE_LABELS,
  WEEKDAY_LONG_LABELS,
  getDefaultScheduleName,
  getTimeZoneOptions,
  resolveDefaultTimeZone,
  validateRecipientEmails,
} from './describe_schedule';
import { DeliveryConnectorField, isChannelUsable } from './delivery_connector_field';
import {
  DeliveryChannelPicker,
  SlackChannelField,
  describeChannelDelivery,
  slackConnectorAttachesPdf,
  slackConnectorTakesChannel,
} from './delivery_channel_fields';
import { getReportChannels } from './delivery_channels';
import { useDeliveryConnectors } from './use_delivery_connectors';

export interface ScheduleReportFlyoutProps {
  serviceName: string;
  /** Report template to schedule when creating; inferred from `report` when editing. */
  reportType?: ReportType;
  /** Default environment preselected when creating a new schedule. */
  defaultEnvironment?: string;
  /** Known environments for the application; shows a select when non-empty. */
  environments?: string[];
  /** Encoded Overview filters prefilled when creating a new schedule. */
  defaultFilters?: string;
  /** KQL query prefilled when creating a new schedule. */
  defaultKuery?: string;
  /** Discovered filter values from the report view to suggest in the filter picker. */
  filterOptions?: OverviewFilterOptions;
  /** Existing report when editing; undefined when creating. */
  report?: ScheduledReport;
  onClose: () => void;
  onSaved?: (report: ScheduledReport) => void;
}

const LIQUID_DELIMITER = /\{\{|\{%/;

const SLACK_CHANNEL_NOT_ALLOWED = i18n.translate(
  'xpack.digitalExperience.reports.scheduleForm.slackChannelNotAllowed',
  { defaultMessage: 'Choose one of the channels this connector is allowed to post to.' }
);

const validateKueryValue = (raw: string): string | undefined => {
  const trimmed = raw.trim();
  if (!trimmed) {
    return undefined;
  }
  if (LIQUID_DELIMITER.test(trimmed)) {
    return i18n.translate('xpack.digitalExperience.reports.scheduleForm.liquidDelimiterError', {
      defaultMessage: "Must not contain template delimiters ('{{' or '{%').",
    });
  }
  const translation = translateKuery(trimmed);
  return 'issue' in translation ? translation.issue : undefined;
};

const BASE_LOOKBACK_DAYS = [1, 7, 14, 30] as const;
const HOUR_OPTIONS = Array.from({ length: 24 }, (_, hour) => ({
  value: String(hour),
  text: String(hour).padStart(2, '0'),
}));
const BASE_MINUTES = [0, 15, 30, 45] as const;
const MONTHDAY_OPTIONS = Array.from({ length: 28 }, (_, index) => ({
  value: String(index + 1),
  text: String(index + 1),
}));

const formatLookbackLabel = (days: number): string =>
  days === 1
    ? i18n.translate('xpack.digitalExperience.reports.scheduleForm.lookbackOneDay', {
        defaultMessage: 'Last 1 day',
      })
    : i18n.translate('xpack.digitalExperience.reports.scheduleForm.lookbackDays', {
        defaultMessage: 'Last {days} days',
        values: { days },
      });

const getErrorMessage = (error: unknown): string => {
  if (error instanceof Error) {
    const message = httpErrorMessage(error);
    if (message) {
      return message;
    }
  }
  return i18n.translate('xpack.digitalExperience.reports.scheduleForm.saveFallbackError', {
    defaultMessage: 'Could not save the scheduled report.',
  });
};

/** Flyout to create or edit a managed scheduled report. */
export function ScheduleReportFlyout({
  serviceName,
  reportType,
  defaultEnvironment,
  environments,
  defaultFilters,
  defaultKuery,
  filterOptions,
  report,
  onClose,
  onSaved,
}: ScheduleReportFlyoutProps) {
  const isEditing = report !== undefined;
  const [selectedReportType, setSelectedReportType] = useState<ReportType>(
    () => report?.reportType ?? reportType ?? REPORT_TYPES[0]
  );
  const showReportTypeSelector = REPORT_TYPES.length > 1 && (!reportType || isEditing);
  const apiClient = useApiClient();
  const {
    notifications: { toasts },
    validateEmailAddresses,
  } = useKibanaServices();
  const { timeZone: defaultTimeZone } = useFormatters();
  const {
    available: schedulesAvailable,
    channels: loadedChannelConnectors,
    isLoading: isLoadingConnectors,
    error: connectorsError,
    refresh: refreshConnectors,
  } = useDeliveryConnectors(true);

  const titleId = useGeneratedHtmlId({ prefix: 'dexScheduleReportTitle' });
  const formId = useGeneratedHtmlId({ prefix: 'dexScheduleReportForm' });

  const [name, setName] = useState(
    () =>
      report?.name ??
      getDefaultScheduleName(
        serviceName,
        defaultEnvironment,
        'WEEKLY',
        report?.reportType ?? reportType ?? REPORT_TYPES[0]
      )
  );
  const [environment, setEnvironment] = useState(
    () => report?.environment ?? defaultEnvironment ?? ''
  );
  const [lookbackDays, setLookbackDays] = useState(
    () => report?.lookbackDays ?? DEFAULT_REPORT_LOOKBACK_DAYS
  );
  const [frequency, setFrequency] = useState<ReportFrequency>(
    () => report?.schedule.frequency ?? 'WEEKLY'
  );
  const [weekday, setWeekday] = useState<ReportWeekday>(() => report?.schedule.weekday ?? 'MO');
  const [monthday, setMonthday] = useState<number>(() => report?.schedule.monthday ?? 1);
  const [hour, setHour] = useState<number>(() => report?.schedule.hour ?? 9);
  const [minute, setMinute] = useState<number>(() => report?.schedule.minute ?? 0);
  const [timeZone, setTimeZone] = useState<string>(
    () => report?.schedule.timeZone ?? resolveDefaultTimeZone(defaultTimeZone)
  );
  const [channels, setChannels] = useState<ReportDeliveryChannel[]>(() =>
    report ? getReportChannels(report) : ['email']
  );
  const [channelsChanged, setChannelsChanged] = useState(false);
  const handleChannelsChange = (next: ReportDeliveryChannel[]) => {
    setChannelsChanged(true);
    setChannels(next);
  };
  const [connectorId, setConnectorId] = useState<string>(() => report?.connectorId ?? '');
  const [recipients, setRecipients] = useState<string[]>(() => report?.recipients ?? []);
  const [recipientInput, setRecipientInput] = useState('');
  const [slackConnectorId, setSlackConnectorId] = useState<string>(
    () => report?.slack?.connectorId ?? ''
  );
  const [slackChannel, setSlackChannel] = useState<string>(() => report?.slack?.channel ?? '');
  const [teamsConnectorId, setTeamsConnectorId] = useState<string>(
    () => report?.teams?.connectorId ?? ''
  );
  // Connectors created from this form, which the list loaded before it does not have yet.
  const [createdConnectors, setCreatedConnectors] = useState<
    Partial<Record<ReportDeliveryChannel, DeliveryConnectorOption[]>>
  >({});
  const channelConnectors = useMemo(
    () =>
      Object.fromEntries(
        REPORT_DELIVERY_CHANNELS.map((channel) => {
          const loaded = loadedChannelConnectors[channel];
          const created = (createdConnectors[channel] ?? []).filter(
            ({ id }) => !loaded.connectors.some((connector) => connector.id === id)
          );
          return [channel, { ...loaded, connectors: [...loaded.connectors, ...created] }];
        })
      ) as Record<ReportDeliveryChannel, DeliveryChannelConnectors>,
    [loadedChannelConnectors, createdConnectors]
  );
  const [filters, setFilters] = useState<OverviewFilters>(() =>
    readOverviewFilters(report?.filters ?? defaultFilters)
  );
  const [filterField, setFilterField] = useState<OverviewFilterName>('device');
  const [filterExclude, setFilterExclude] = useState<boolean>(false);
  const [filterValueInput, setFilterValueInput] = useState('');
  const [filterError, setFilterError] = useState<string | undefined>();
  const [kuery, setKuery] = useState<string>(() => report?.kuery ?? defaultKuery ?? '');
  const [onlyOnRegression, setOnlyOnRegression] = useState<boolean>(
    () => report?.onlyOnRegression ?? false
  );
  const [enabled, setEnabled] = useState<boolean>(() => report?.enabled ?? true);

  const [submitted, setSubmitted] = useState(false);
  const [recipientError, setRecipientError] = useState<string | undefined>();
  const [submitError, setSubmitError] = useState<string | undefined>();
  const [isSaving, setIsSaving] = useState(false);

  // Auto-select the first non-deprecated connector of a channel when creating a new schedule.
  const firstConnectorIds = Object.fromEntries(
    REPORT_DELIVERY_CHANNELS.map((channel) => [
      channel,
      [...channelConnectors[channel].connectors].sort(
        (a, b) => Number(Boolean(a.isDeprecated)) - Number(Boolean(b.isDeprecated))
      )[0]?.id,
    ])
  );
  const firstEmailConnectorId = firstConnectorIds.email;
  const firstSlackConnectorId = firstConnectorIds.slack;
  const firstTeamsConnectorId = firstConnectorIds.teams;
  // A new schedule starts on email. Where only another channel has a connector, start on that one,
  // so Save is not disabled until email is unchecked.
  const firstUsableChannel = REPORT_DELIVERY_CHANNELS.find((channel) =>
    isChannelUsable(channelConnectors[channel])
  );
  useEffect(() => {
    if (isEditing || channelsChanged || !firstUsableChannel || firstUsableChannel === 'email') {
      return;
    }
    setChannels((current) => (current.includes('email') ? [firstUsableChannel] : current));
  }, [isEditing, channelsChanged, firstUsableChannel]);
  useEffect(() => {
    if (!isEditing && !connectorId && firstEmailConnectorId) {
      setConnectorId(firstEmailConnectorId);
    }
  }, [isEditing, connectorId, firstEmailConnectorId]);
  useEffect(() => {
    if (!isEditing && !slackConnectorId && firstSlackConnectorId) {
      setSlackConnectorId(firstSlackConnectorId);
    }
  }, [isEditing, slackConnectorId, firstSlackConnectorId]);
  useEffect(() => {
    if (!isEditing && !teamsConnectorId && firstTeamsConnectorId) {
      setTeamsConnectorId(firstTeamsConnectorId);
    }
  }, [isEditing, teamsConnectorId, firstTeamsConnectorId]);

  // Selects the connector the user just created for its channel and reloads the list, which the
  // created connector stands in for until the reload has it.
  const handleConnectorCreated = (
    channel: ReportDeliveryChannel,
    connector: DeliveryConnectorOption
  ) => {
    setCreatedConnectors((current) => ({
      ...current,
      [channel]: [...(current[channel] ?? []), connector],
    }));
    if (channel === 'email') {
      setConnectorId(connector.id);
    } else if (channel === 'slack') {
      setSlackConnectorId(connector.id);
    } else {
      setTeamsConnectorId(connector.id);
    }
    refreshConnectors();
  };

  const handleClose = () => {
    if (!isSaving) {
      onClose();
    }
  };

  const handleReportTypeChange = (nextReportType: ReportType) => {
    if (!isEditing) {
      const currentDefaultName = getDefaultScheduleName(
        serviceName,
        environment || undefined,
        frequency,
        selectedReportType
      );
      if (name === currentDefaultName) {
        setName(
          getDefaultScheduleName(serviceName, environment || undefined, frequency, nextReportType)
        );
      }
    }
    setSelectedReportType(nextReportType);
  };

  const handleFrequencyChange = (nextFrequency: ReportFrequency) => {
    if (!isEditing) {
      if (lookbackDays === DEFAULT_LOOKBACK_BY_FREQUENCY[frequency]) {
        setLookbackDays(DEFAULT_LOOKBACK_BY_FREQUENCY[nextFrequency]);
      }
      const currentDefaultName = getDefaultScheduleName(
        serviceName,
        environment || undefined,
        frequency,
        selectedReportType
      );
      if (name === currentDefaultName) {
        setName(
          getDefaultScheduleName(
            serviceName,
            environment || undefined,
            nextFrequency,
            selectedReportType
          )
        );
      }
    }
    setFrequency(nextFrequency);
  };

  const handleEnvironmentChange = (nextEnvironment: string) => {
    if (!isEditing) {
      const currentDefaultName = getDefaultScheduleName(
        serviceName,
        environment || undefined,
        frequency,
        selectedReportType
      );
      if (name === currentDefaultName) {
        setName(
          getDefaultScheduleName(
            serviceName,
            nextEnvironment || undefined,
            frequency,
            selectedReportType
          )
        );
      }
    }
    setEnvironment(nextEnvironment);
  };

  const timeZoneOptions = useMemo<EuiComboBoxOptionOption[]>(() => {
    const zones = getTimeZoneOptions();
    const withCurrent = zones.includes(timeZone) ? zones : [timeZone, ...zones];
    return withCurrent.map((zone) => ({ label: zone }));
  }, [timeZone]);

  const environmentSelectOptions = useMemo(() => {
    if (!environments || environments.length === 0) {
      return undefined;
    }
    const known = new Set(environments);
    if (report?.environment) {
      known.add(report.environment);
    }
    if (defaultEnvironment) {
      known.add(defaultEnvironment);
    }
    if (environment) {
      known.add(environment);
    }
    return [
      {
        value: '',
        text: i18n.translate('xpack.digitalExperience.reports.scheduleForm.allEnvironments', {
          defaultMessage: 'All environments',
        }),
      },
      ...[...known].sort().map((value) => ({ value, text: getEnvironmentLabel(value) })),
    ];
  }, [environments, report?.environment, defaultEnvironment, environment]);

  const lookbackOptions = useMemo(() => {
    const values = new Set<number>(BASE_LOOKBACK_DAYS);
    values.add(lookbackDays);
    return [...values]
      .sort((a, b) => a - b)
      .map((days) => ({ value: String(days), text: formatLookbackLabel(days) }));
  }, [lookbackDays]);

  const minuteOptions = useMemo(() => {
    const values = new Set<number>(BASE_MINUTES);
    values.add(minute);
    return [...values]
      .sort((a, b) => a - b)
      .map((value) => ({ value: String(value), text: String(value).padStart(2, '0') }));
  }, [minute]);

  const hasConnector = (channel: ReportDeliveryChannel, id: string): boolean =>
    channelConnectors[channel].connectors.some((connector) => connector.id === id);
  const emailChosen = channels.includes('email');
  const slackChosen = channels.includes('slack');
  const teamsChosen = channels.includes('teams');
  const selectedSlackConnector = channelConnectors.slack.connectors.find(
    ({ id }) => id === slackConnectorId
  );
  const selectedSlackConnectorTypeId = selectedSlackConnector?.connectorTypeId;
  const slackTakesChannel = slackConnectorTakesChannel(selectedSlackConnectorTypeId);
  const slackAttachesPdf = slackConnectorAttachesPdf(selectedSlackConnector);

  const nameError =
    submitted && name.trim().length === 0
      ? i18n.translate('xpack.digitalExperience.reports.scheduleForm.nameRequired', {
          defaultMessage: 'Enter a name for the scheduled report.',
        })
      : undefined;

  const channelsError =
    submitted && channels.length === 0
      ? i18n.translate('xpack.digitalExperience.reports.scheduleForm.channelsRequired', {
          defaultMessage: 'Choose at least one way to deliver the report.',
        })
      : undefined;

  const slackChannelIssue = (): string | undefined => {
    const trimmed = slackChannel.trim();
    if (!slackTakesChannel) {
      return undefined;
    }
    // A connector with an allowed list is picked from, so an empty choice asks for one of them.
    if (!trimmed && selectedSlackConnector?.allowedChannels?.length) {
      return SLACK_CHANNEL_NOT_ALLOWED;
    }
    if (!trimmed) {
      return i18n.translate('xpack.digitalExperience.reports.scheduleForm.slackChannelRequired', {
        defaultMessage: 'Enter the Slack channel to post to.',
      });
    }
    if (LIQUID_DELIMITER.test(trimmed)) {
      return i18n.translate('xpack.digitalExperience.reports.scheduleForm.liquidDelimiterError', {
        defaultMessage: "Must not contain template delimiters ('{{' or '{%').",
      });
    }
    if (slackAttachesPdf && !isSlackChannelId(trimmed)) {
      return i18n.translate('xpack.digitalExperience.reports.scheduleForm.slackChannelIdOnly', {
        defaultMessage: 'Use the ID of the channel, like C0123456789, instead of its name.',
      });
    }
    if (
      selectedSlackConnectorTypeId === SLACK_API_CONNECTOR_TYPE_ID &&
      !isSlackChannelId(trimmed) &&
      !isSlackChannelName(trimmed)
    ) {
      return i18n.translate('xpack.digitalExperience.reports.scheduleForm.slackChannelIdOrName', {
        defaultMessage:
          'Use the ID of the channel, like C0123456789, or its name starting with #, like #web-performance.',
      });
    }
    if (!isSlackChannelAllowed(trimmed, selectedSlackConnector?.allowedChannels)) {
      return SLACK_CHANNEL_NOT_ALLOWED;
    }
    return undefined;
  };
  const slackChannelError = submitted && slackChosen ? slackChannelIssue() : undefined;

  const recipientsValidationError =
    recipientError ??
    (submitted && emailChosen && recipients.length === 0
      ? i18n.translate('xpack.digitalExperience.reports.scheduleForm.recipientsRequired', {
          defaultMessage: 'Add at least one recipient email address.',
        })
      : undefined);

  const parseAndAppendRecipients = (rawValue: string): string[] | undefined => {
    const candidates = rawValue
      .split(/[\s,;]+/)
      .map((entry) => entry.trim())
      .filter(Boolean);
    if (candidates.length === 0) {
      return recipients;
    }
    const { invalid, notAllowed } = validateRecipientEmails(candidates, validateEmailAddresses);
    if (notAllowed.length > 0) {
      setRecipientError(
        i18n.translate('xpack.digitalExperience.reports.scheduleForm.emailNotAllowed', {
          defaultMessage: '"{email}" is not allowed by the email domain allowlist.',
          values: { email: notAllowed[0] },
        })
      );
      return undefined;
    }
    if (invalid.length > 0) {
      setRecipientError(
        i18n.translate('xpack.digitalExperience.reports.scheduleForm.invalidEmail', {
          defaultMessage: '"{email}" is not a valid email address.',
          values: { email: invalid[0] },
        })
      );
      return undefined;
    }
    const seen = new Set(recipients.map((entry) => entry.toLowerCase()));
    const next = [...recipients];
    for (const candidate of candidates) {
      const normalized = candidate.toLowerCase();
      if (!seen.has(normalized)) {
        seen.add(normalized);
        next.push(candidate);
      }
    }
    if (next.length > MAX_REPORT_RECIPIENTS) {
      setRecipientError(
        i18n.translate('xpack.digitalExperience.reports.scheduleForm.tooManyRecipients', {
          defaultMessage: 'A scheduled report can have at most {max} recipients.',
          values: { max: MAX_REPORT_RECIPIENTS },
        })
      );
      return undefined;
    }
    setRecipientError(undefined);
    setRecipients(next);
    setRecipientInput('');
    return next;
  };

  const handleCreateRecipient = (searchValue: string) =>
    parseAndAppendRecipients(searchValue) !== undefined;

  const filterValueSuggestions = useMemo<EuiComboBoxOptionOption[]>(
    () => (filterOptions?.[filterField] ?? []).map(({ key }) => ({ label: key })),
    [filterOptions, filterField]
  );

  const handleSetFilter = (field: OverviewFilterName, values: FilterValue[]) => {
    setFilterError(undefined);
    setFilters((current) => {
      const next: OverviewFilters = { ...current };
      if (values.length === 0) {
        delete next[field];
      } else {
        next[field] = values;
      }
      return next;
    });
  };

  const handleAddFilterValue = (rawValue: string): OverviewFilters | undefined => {
    const trimmed = rawValue.trim();
    if (!trimmed) {
      return filters;
    }
    if (LIQUID_DELIMITER.test(trimmed)) {
      setFilterError(
        i18n.translate('xpack.digitalExperience.reports.scheduleForm.liquidDelimiterError', {
          defaultMessage: "Must not contain template delimiters ('{{' or '{%').",
        })
      );
      return undefined;
    }
    if (trimmed.length > OVERVIEW_FILTER_MAX_LENGTHS[filterField]) {
      setFilterError(
        i18n.translate('xpack.digitalExperience.reports.scheduleForm.filterValueTooLong', {
          defaultMessage: 'Value must be at most {max} characters.',
          values: { max: OVERVIEW_FILTER_MAX_LENGTHS[filterField] },
        })
      );
      return undefined;
    }
    const currentValues = filters[filterField] ?? [];
    const alreadyExists = currentValues.some((item) => item.value === trimmed);
    if (!alreadyExists && currentValues.length >= FILTER_VALUE_CAP) {
      setFilterError(
        i18n.translate('xpack.digitalExperience.reports.scheduleForm.tooManyFilterValues', {
          defaultMessage: 'A filter can have at most {max} values.',
          values: { max: FILTER_VALUE_CAP },
        })
      );
      return undefined;
    }
    const nextValues = alreadyExists
      ? currentValues.map((item) =>
          item.value === trimmed ? { value: trimmed, exclude: filterExclude } : item
        )
      : toggleFilterValue(currentValues, trimmed, filterExclude);
    const nextFilters: OverviewFilters = { ...filters, [filterField]: nextValues };
    const encoded = encodeOverviewFilters(nextFilters);
    const issue = encoded ? overviewFiltersParamIssue(encoded) : undefined;
    if (issue) {
      setFilterError(issue);
      return undefined;
    }
    setFilterError(undefined);
    setFilters(nextFilters);
    setFilterValueInput('');
    return nextFilters;
  };

  const kueryValidationError = submitted ? validateKueryValue(kuery) : undefined;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    setSubmitError(undefined);

    // Commit any email address or filter value left typed in the input when Save is clicked directly.
    const effectiveRecipients = !emailChosen
      ? []
      : recipientInput.trim()
        ? parseAndAppendRecipients(recipientInput)
        : recipients;
    const effectiveFilters = filterValueInput.trim()
      ? handleAddFilterValue(filterValueInput)
      : filters;

    const trimmedName = name.trim();
    const trimmedKuery = kuery.trim();
    const kueryIssue = validateKueryValue(trimmedKuery);
    const encodedFilters = effectiveFilters ? encodeOverviewFilters(effectiveFilters) : undefined;
    const filtersIssue =
      encodedFilters && LIQUID_DELIMITER.test(encodedFilters)
        ? i18n.translate('xpack.digitalExperience.reports.scheduleForm.liquidDelimiterError', {
            defaultMessage: "Must not contain template delimiters ('{{' or '{%').",
          })
        : encodedFilters
          ? overviewFiltersParamIssue(encodedFilters)
          : undefined;
    if (filtersIssue) {
      setFilterError(filtersIssue);
    }

    if (
      schedulesAvailable === false ||
      channels.length === 0 ||
      !trimmedName ||
      (emailChosen &&
        (!hasConnector('email', connectorId) ||
          !effectiveRecipients ||
          effectiveRecipients.length === 0)) ||
      (slackChosen && (!hasConnector('slack', slackConnectorId) || Boolean(slackChannelIssue()))) ||
      (teamsChosen && !hasConnector('teams', teamsConnectorId)) ||
      !effectiveFilters ||
      Boolean(kueryIssue) ||
      Boolean(filtersIssue)
    ) {
      return;
    }

    const body: ScheduledReportInput = {
      reportType: selectedReportType,
      name: trimmedName,
      ...(environment.trim() ? { environment: environment.trim() } : {}),
      ...(encodedFilters ? { filters: encodedFilters } : {}),
      ...(trimmedKuery ? { kuery: trimmedKuery } : {}),
      lookbackDays,
      schedule: {
        frequency,
        ...(frequency === 'WEEKLY' ? { weekday } : {}),
        ...(frequency === 'MONTHLY' ? { monthday } : {}),
        hour,
        minute,
        timeZone,
      },
      ...(emailChosen ? { connectorId, recipients: effectiveRecipients ?? [] } : {}),
      ...(slackChosen
        ? {
            slack: {
              connectorId: slackConnectorId,
              ...(slackTakesChannel ? { channel: slackChannel.trim() } : {}),
            },
          }
        : {}),
      ...(teamsChosen ? { teams: { connectorId: teamsConnectorId } } : {}),
      ...(onlyOnRegression ? { onlyOnRegression: true } : {}),
      enabled,
    };

    setIsSaving(true);
    try {
      const saved = isEditing
        ? await apiClient.fetch(SCHEDULED_REPORT_UPDATE_ENDPOINT, {
            params: {
              path: { serviceName, scheduleId: report.id },
              body: {
                ...body,
                ...(report.version !== undefined ? { expectedVersion: report.version } : {}),
              },
            },
          })
        : await apiClient.fetch(SCHEDULED_REPORTS_CREATE_ENDPOINT, {
            params: { path: { serviceName }, body },
          });

      toasts.addSuccess(
        isEditing
          ? i18n.translate('xpack.digitalExperience.reports.scheduleForm.updatedToast', {
              defaultMessage: 'Updated {name}',
              values: { name: saved.name },
            })
          : i18n.translate('xpack.digitalExperience.reports.scheduleForm.createdToast', {
              defaultMessage: 'Scheduled {name}',
              values: { name: saved.name },
            })
      );
      onSaved?.(saved);
      onClose();
    } catch (error) {
      setSubmitError(getErrorMessage(error));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <EuiFlyout
      ownFocus
      size="m"
      onClose={handleClose}
      aria-labelledby={titleId}
      data-test-subj="digitalExperienceScheduleReportFlyout"
    >
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="m">
          <h2 id={titleId}>
            {isEditing
              ? i18n.translate('xpack.digitalExperience.reports.scheduleForm.editTitle', {
                  defaultMessage: 'Edit scheduled report',
                })
              : showReportTypeSelector
                ? i18n.translate(
                    'xpack.digitalExperience.reports.scheduleForm.createGenericTitle',
                    {
                      defaultMessage: 'Schedule report',
                    }
                  )
                : i18n.translate('xpack.digitalExperience.reports.scheduleForm.createTitle', {
                    defaultMessage: 'Schedule {reportType} report',
                    values: { reportType: REPORT_TYPE_LABELS[selectedReportType] },
                  })}
          </h2>
        </EuiTitle>
      </EuiFlyoutHeader>

      <EuiFlyoutBody>
        {submitError && (
          <>
            <KbnDangerCallout
              announceOnMount
              title={i18n.translate('xpack.digitalExperience.reports.scheduleForm.saveErrorTitle', {
                defaultMessage: 'Could not save scheduled report',
              })}
              text={<p>{submitError}</p>}
              data-test-subj="digitalExperienceScheduleReportError"
            />
            <EuiSpacer size="m" />
          </>
        )}

        <EuiForm id={formId} component="form" onSubmit={handleSubmit}>
          {showReportTypeSelector && (
            <>
              <EuiFormRow
                label={i18n.translate(
                  'xpack.digitalExperience.reports.scheduleForm.reportTypeLabel',
                  { defaultMessage: 'Report type' }
                )}
                fullWidth
              >
                <EuiSelect
                  fullWidth
                  disabled={isEditing}
                  options={REPORT_TYPES.map((type) => ({
                    value: type,
                    text: REPORT_TYPE_LABELS[type],
                  }))}
                  value={selectedReportType}
                  onChange={(event) => handleReportTypeChange(event.target.value as ReportType)}
                  data-test-subj="digitalExperienceScheduleReportType"
                />
              </EuiFormRow>
              <EuiSpacer size="m" />
            </>
          )}

          <EuiFormRow
            label={i18n.translate('xpack.digitalExperience.reports.scheduleForm.nameLabel', {
              defaultMessage: 'Report name',
            })}
            isInvalid={Boolean(nameError)}
            error={nameError}
            fullWidth
          >
            <EuiFieldText
              fullWidth
              value={name}
              maxLength={MAX_SCHEDULED_REPORT_NAME_LENGTH}
              isInvalid={Boolean(nameError)}
              onChange={(event) => setName(event.target.value)}
              data-test-subj="digitalExperienceScheduleReportName"
            />
          </EuiFormRow>

          <EuiSpacer size="m" />

          <EuiFlexGroup gutterSize="m">
            <EuiFlexItem>
              <EuiFormRow
                label={i18n.translate(
                  'xpack.digitalExperience.reports.scheduleForm.environmentLabel',
                  { defaultMessage: 'Environment' }
                )}
                fullWidth
              >
                {environmentSelectOptions ? (
                  <EuiSelect
                    fullWidth
                    options={environmentSelectOptions}
                    value={environment}
                    onChange={(event) => handleEnvironmentChange(event.target.value)}
                    data-test-subj="digitalExperienceScheduleReportEnvironment"
                  />
                ) : (
                  <EuiFieldText
                    fullWidth
                    value={environment}
                    maxLength={MAX_ENVIRONMENT_LENGTH}
                    placeholder={i18n.translate(
                      'xpack.digitalExperience.reports.scheduleForm.allEnvironments',
                      { defaultMessage: 'All environments' }
                    )}
                    onChange={(event) => handleEnvironmentChange(event.target.value)}
                    data-test-subj="digitalExperienceScheduleReportEnvironment"
                  />
                )}
              </EuiFormRow>
            </EuiFlexItem>
            <EuiFlexItem>
              <EuiFormRow
                label={i18n.translate(
                  'xpack.digitalExperience.reports.scheduleForm.lookbackLabel',
                  { defaultMessage: 'Reporting period' }
                )}
                fullWidth
              >
                <EuiSelect
                  fullWidth
                  options={lookbackOptions}
                  value={String(lookbackDays)}
                  onChange={(event) => setLookbackDays(Number(event.target.value))}
                  data-test-subj="digitalExperienceScheduleReportLookback"
                />
              </EuiFormRow>
            </EuiFlexItem>
          </EuiFlexGroup>

          <EuiHorizontalRule margin="l" />

          <EuiTitle size="xs">
            <h3>
              {i18n.translate('xpack.digitalExperience.reports.scheduleForm.filtersHeading', {
                defaultMessage: 'Filters (optional)',
              })}
            </h3>
          </EuiTitle>
          <EuiSpacer size="s" />

          <EuiFormRow
            label={i18n.translate(
              'xpack.digitalExperience.reports.scheduleForm.attributeFiltersLabel',
              { defaultMessage: 'Attribute filters' }
            )}
            helpText={
              FILTER_NOTES[filterField] ??
              i18n.translate('xpack.digitalExperience.reports.scheduleForm.attributeFiltersHelp', {
                defaultMessage: 'Select or enter a value and press Enter to add a filter.',
              })
            }
            isInvalid={Boolean(filterError)}
            error={filterError}
            fullWidth
          >
            <EuiFlexGroup gutterSize="s">
              <EuiFlexItem grow={false} css={{ minInlineSize: 130 }}>
                <EuiSelect
                  aria-label={i18n.translate(
                    'xpack.digitalExperience.reports.scheduleForm.filterFieldAriaLabel',
                    { defaultMessage: 'Filter field' }
                  )}
                  options={OVERVIEW_FILTER_NAMES.map((field) => ({
                    value: field,
                    text: OVERVIEW_FILTER_LABELS[field],
                  }))}
                  value={filterField}
                  onChange={(event) => {
                    setFilterField(event.target.value as OverviewFilterName);
                    setFilterError(undefined);
                  }}
                  data-test-subj="digitalExperienceScheduleReportFilterField"
                />
              </EuiFlexItem>
              <EuiFlexItem grow={false} css={{ minInlineSize: 90 }}>
                <EuiSelect
                  aria-label={i18n.translate(
                    'xpack.digitalExperience.reports.scheduleForm.filterOperatorAriaLabel',
                    { defaultMessage: 'Filter operator' }
                  )}
                  options={[
                    {
                      value: 'include',
                      text: i18n.translate(
                        'xpack.digitalExperience.reports.scheduleForm.filterOperatorIs',
                        { defaultMessage: 'is' }
                      ),
                    },
                    {
                      value: 'exclude',
                      text: i18n.translate(
                        'xpack.digitalExperience.reports.scheduleForm.filterOperatorIsNot',
                        { defaultMessage: 'is not' }
                      ),
                    },
                  ]}
                  value={filterExclude ? 'exclude' : 'include'}
                  onChange={(event) => setFilterExclude(event.target.value === 'exclude')}
                  data-test-subj="digitalExperienceScheduleReportFilterOperator"
                />
              </EuiFlexItem>
              <EuiFlexItem>
                <EuiComboBox
                  fullWidth
                  singleSelection={{ asPlainText: true }}
                  isClearable={false}
                  options={filterValueSuggestions}
                  selectedOptions={[]}
                  placeholder={i18n.translate(
                    'xpack.digitalExperience.reports.scheduleForm.filterValuePlaceholder',
                    { defaultMessage: 'Select or enter a value' }
                  )}
                  customOptionText={i18n.translate(
                    'xpack.digitalExperience.reports.scheduleForm.filterValueCustomOption',
                    { defaultMessage: "Add '{searchValue}'" }
                  )}
                  onChange={(selected) => {
                    if (selected[0]) {
                      handleAddFilterValue(selected[0].label);
                    }
                  }}
                  onSearchChange={(searchValue) => {
                    setFilterValueInput(searchValue);
                    if (filterError) {
                      setFilterError(undefined);
                    }
                  }}
                  onCreateOption={(searchValue) => handleAddFilterValue(searchValue) !== undefined}
                  isInvalid={Boolean(filterError)}
                  data-test-subj="digitalExperienceScheduleReportFilterValue"
                />
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiFormRow>

          {Object.keys(filters).length > 0 && (
            <>
              <EuiSpacer size="s" />
              <OverviewFilterPills
                filters={filters}
                setFilter={handleSetFilter}
                onClear={() => {
                  setFilterError(undefined);
                  setFilters({});
                }}
                isSplit
              />
            </>
          )}

          <EuiSpacer size="m" />

          <EuiFormRow
            label={i18n.translate('xpack.digitalExperience.reports.scheduleForm.kueryLabel', {
              defaultMessage: 'KQL filter',
            })}
            helpText={i18n.translate('xpack.digitalExperience.reports.scheduleForm.kueryHelp', {
              defaultMessage: 'Filter by any stored OTel field using KQL.',
            })}
            isInvalid={Boolean(kueryValidationError)}
            error={kueryValidationError}
            fullWidth
          >
            <EuiFieldText
              fullWidth
              value={kuery}
              maxLength={OVERVIEW_KUERY_MAX_LENGTH}
              placeholder={i18n.translate(
                'xpack.digitalExperience.reports.scheduleForm.kueryPlaceholder',
                { defaultMessage: 'e.g. user_agent.name : "Chrome"' }
              )}
              isInvalid={Boolean(kueryValidationError)}
              onChange={(event) => setKuery(event.target.value)}
              data-test-subj="digitalExperienceScheduleReportKuery"
            />
          </EuiFormRow>

          <EuiHorizontalRule margin="l" />

          <EuiTitle size="xs">
            <h3>
              {i18n.translate('xpack.digitalExperience.reports.scheduleForm.scheduleHeading', {
                defaultMessage: 'Schedule',
              })}
            </h3>
          </EuiTitle>
          <EuiSpacer size="s" />

          <EuiFlexGroup gutterSize="m">
            <EuiFlexItem>
              <EuiFormRow
                label={i18n.translate(
                  'xpack.digitalExperience.reports.scheduleForm.frequencyLabel',
                  { defaultMessage: 'Frequency' }
                )}
                fullWidth
              >
                <EuiSelect
                  fullWidth
                  options={REPORT_FREQUENCIES.map((value) => ({
                    value,
                    text: FREQUENCY_LABELS[value],
                  }))}
                  value={frequency}
                  onChange={(event) => handleFrequencyChange(event.target.value as ReportFrequency)}
                  data-test-subj="digitalExperienceScheduleReportFrequency"
                />
              </EuiFormRow>
            </EuiFlexItem>

            {frequency === 'WEEKLY' && (
              <EuiFlexItem>
                <EuiFormRow
                  label={i18n.translate(
                    'xpack.digitalExperience.reports.scheduleForm.weekdayLabel',
                    { defaultMessage: 'Day of week' }
                  )}
                  fullWidth
                >
                  <EuiSelect
                    fullWidth
                    options={REPORT_WEEKDAYS.map((value) => ({
                      value,
                      text: WEEKDAY_LONG_LABELS[value],
                    }))}
                    value={weekday}
                    onChange={(event) => setWeekday(event.target.value as ReportWeekday)}
                    data-test-subj="digitalExperienceScheduleReportWeekday"
                  />
                </EuiFormRow>
              </EuiFlexItem>
            )}

            {frequency === 'MONTHLY' && (
              <EuiFlexItem>
                <EuiFormRow
                  label={i18n.translate(
                    'xpack.digitalExperience.reports.scheduleForm.monthdayLabel',
                    { defaultMessage: 'Day of month' }
                  )}
                  fullWidth
                >
                  <EuiSelect
                    fullWidth
                    options={MONTHDAY_OPTIONS}
                    value={String(monthday)}
                    onChange={(event) => setMonthday(Number(event.target.value))}
                    data-test-subj="digitalExperienceScheduleReportMonthday"
                  />
                </EuiFormRow>
              </EuiFlexItem>
            )}
          </EuiFlexGroup>

          <EuiSpacer size="m" />

          <EuiFlexGroup gutterSize="m">
            <EuiFlexItem grow={false}>
              <EuiFormRow
                label={i18n.translate('xpack.digitalExperience.reports.scheduleForm.hourLabel', {
                  defaultMessage: 'Hour',
                })}
              >
                <EuiSelect
                  options={HOUR_OPTIONS}
                  value={String(hour)}
                  onChange={(event) => setHour(Number(event.target.value))}
                  data-test-subj="digitalExperienceScheduleReportHour"
                />
              </EuiFormRow>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiFormRow
                label={i18n.translate('xpack.digitalExperience.reports.scheduleForm.minuteLabel', {
                  defaultMessage: 'Minute',
                })}
              >
                <EuiSelect
                  options={minuteOptions}
                  value={String(minute)}
                  onChange={(event) => setMinute(Number(event.target.value))}
                  data-test-subj="digitalExperienceScheduleReportMinute"
                />
              </EuiFormRow>
            </EuiFlexItem>
            <EuiFlexItem>
              <EuiFormRow
                label={i18n.translate(
                  'xpack.digitalExperience.reports.scheduleForm.timeZoneLabel',
                  { defaultMessage: 'Time zone' }
                )}
                fullWidth
              >
                <EuiComboBox
                  fullWidth
                  singleSelection={{ asPlainText: true }}
                  isClearable={false}
                  options={timeZoneOptions}
                  selectedOptions={[{ label: timeZone }]}
                  onChange={(selected) => {
                    if (selected[0]?.label) {
                      setTimeZone(selected[0].label);
                    }
                  }}
                  data-test-subj="digitalExperienceScheduleReportTimeZone"
                />
              </EuiFormRow>
            </EuiFlexItem>
          </EuiFlexGroup>

          <EuiHorizontalRule margin="l" />

          <EuiTitle size="xs">
            <h3>
              {i18n.translate('xpack.digitalExperience.reports.scheduleForm.deliveryHeading', {
                defaultMessage: 'Delivery',
              })}
            </h3>
          </EuiTitle>
          <EuiSpacer size="s" />

          {connectorsError ? (
            <KbnDangerCallout
              announceOnMount
              title={i18n.translate(
                'xpack.digitalExperience.reports.scheduleForm.connectorsErrorTitle',
                { defaultMessage: 'Could not load connectors' }
              )}
              text={<p>{httpErrorMessage(connectorsError)}</p>}
              actionProps={{
                primary: {
                  'data-test-subj': 'digitalExperienceScheduleReportFlyoutRetryButton',
                  ...getEbtProps({
                    action: DIGITAL_EXPERIENCE_EBT_ACTIONS.RETRY_LOAD,
                    element: REPORTS_EBT_ELEMENTS.SCHEDULED_REPORT_CONNECTORS_RETRY,
                  }),
                  onClick: refreshConnectors,
                  children: i18n.translate(
                    'xpack.digitalExperience.reports.scheduleForm.retryConnectors',
                    { defaultMessage: 'Retry' }
                  ),
                },
              }}
            />
          ) : !isLoadingConnectors && schedulesAvailable === false ? (
            <KbnWarningCallout
              announceOnMount
              title={i18n.translate(
                'xpack.digitalExperience.reports.scheduleForm.schedulesUnavailableTitle',
                { defaultMessage: 'Scheduled reports are unavailable' }
              )}
              data-test-subj="digitalExperienceScheduleReportUnavailable"
              text={
                <p>
                  {i18n.translate(
                    'xpack.digitalExperience.reports.scheduleForm.schedulesUnavailableBody',
                    {
                      defaultMessage:
                        'Workflows must be enabled and licensed on this cluster to schedule reports.',
                    }
                  )}
                </p>
              }
            />
          ) : (
            <>
              <DeliveryChannelPicker
                selected={channels}
                onChange={handleChannelsChange}
                error={channelsError}
              />

              {emailChosen ? (
                <>
                  <EuiSpacer size="m" />
                  <DeliveryConnectorField
                    channel="email"
                    connectors={channelConnectors.email}
                    isLoading={isLoadingConnectors}
                    value={connectorId}
                    onChange={setConnectorId}
                    submitted={submitted}
                    onRefresh={refreshConnectors}
                    onConnectorCreated={(connector) => handleConnectorCreated('email', connector)}
                  />

                  <EuiSpacer size="m" />

                  <EuiFormRow
                    label={i18n.translate(
                      'xpack.digitalExperience.reports.scheduleForm.recipientsLabel',
                      { defaultMessage: 'Recipients' }
                    )}
                    helpText={i18n.translate(
                      'xpack.digitalExperience.reports.scheduleForm.recipientsHelp',
                      { defaultMessage: 'Enter email addresses and press Enter after each.' }
                    )}
                    isInvalid={Boolean(recipientsValidationError)}
                    error={recipientsValidationError}
                    fullWidth
                  >
                    <EuiComboBox
                      fullWidth
                      noSuggestions
                      placeholder={i18n.translate(
                        'xpack.digitalExperience.reports.scheduleForm.recipientsPlaceholder',
                        { defaultMessage: 'name@example.com' }
                      )}
                      selectedOptions={recipients.map((email) => ({ label: email }))}
                      onChange={(selected) => {
                        setRecipientError(undefined);
                        setRecipients(selected.map(({ label }) => label));
                      }}
                      onSearchChange={(searchValue) => {
                        setRecipientInput(searchValue);
                        if (recipientError) {
                          setRecipientError(undefined);
                        }
                      }}
                      onCreateOption={handleCreateRecipient}
                      isInvalid={Boolean(recipientsValidationError)}
                      data-test-subj="digitalExperienceScheduleReportRecipients"
                    />
                  </EuiFormRow>
                </>
              ) : null}

              {slackChosen ? (
                <>
                  <EuiSpacer size="m" />
                  <DeliveryConnectorField
                    channel="slack"
                    connectors={channelConnectors.slack}
                    isLoading={isLoadingConnectors}
                    value={slackConnectorId}
                    onChange={setSlackConnectorId}
                    submitted={submitted}
                    onRefresh={refreshConnectors}
                    onConnectorCreated={(connector) => handleConnectorCreated('slack', connector)}
                    helpText={describeChannelDelivery('slack', selectedSlackConnector)}
                  />
                  {selectedSlackConnectorTypeId ? (
                    <>
                      <EuiSpacer size="m" />
                      <SlackChannelField
                        connectorTypeId={selectedSlackConnectorTypeId}
                        attachesPdf={slackAttachesPdf}
                        allowedChannels={selectedSlackConnector?.allowedChannels}
                        value={slackChannel}
                        onChange={setSlackChannel}
                        error={slackChannelError}
                      />
                    </>
                  ) : null}
                </>
              ) : null}

              {teamsChosen ? (
                <>
                  <EuiSpacer size="m" />
                  <DeliveryConnectorField
                    channel="teams"
                    connectors={channelConnectors.teams}
                    isLoading={isLoadingConnectors}
                    value={teamsConnectorId}
                    onChange={setTeamsConnectorId}
                    submitted={submitted}
                    onRefresh={refreshConnectors}
                    onConnectorCreated={(connector) => handleConnectorCreated('teams', connector)}
                    helpText={describeChannelDelivery('teams')}
                  />
                </>
              ) : null}
            </>
          )}

          <EuiSpacer size="m" />

          <EuiFormRow
            fullWidth
            helpText={i18n.translate(
              'xpack.digitalExperience.reports.scheduleForm.onlyOnRegressionHelp',
              {
                defaultMessage:
                  'Skips a scheduled run in which nothing got worse than in the previous period. A report you run yourself is always sent, and a skipped run still shows as completed.',
              }
            )}
          >
            <EuiSwitch
              label={i18n.translate(
                'xpack.digitalExperience.reports.scheduleForm.onlyOnRegressionLabel',
                { defaultMessage: 'Send only when something got worse' }
              )}
              checked={onlyOnRegression}
              onChange={(event) => setOnlyOnRegression(event.target.checked)}
              data-test-subj="digitalExperienceScheduleReportOnlyOnRegression"
            />
          </EuiFormRow>

          <EuiSpacer size="m" />

          <EuiFormRow fullWidth>
            <EuiSwitch
              label={i18n.translate('xpack.digitalExperience.reports.scheduleForm.enabledLabel', {
                defaultMessage: 'Enable schedule',
              })}
              checked={enabled}
              onChange={(event) => setEnabled(event.target.checked)}
              data-test-subj="digitalExperienceScheduleReportEnabled"
            />
          </EuiFormRow>
        </EuiForm>
      </EuiFlyoutBody>

      <EuiFlyoutFooter>
        <EuiFlexGroup justifyContent="spaceBetween">
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              data-test-subj="digitalExperienceScheduleReportFlyoutCancelButton"
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CANCEL_SCHEDULED_REPORT,
                element: REPORTS_EBT_ELEMENTS.SCHEDULED_REPORT_CANCEL,
              })}
              iconType="cross"
              disabled={isSaving}
              onClick={handleClose}
              flush="left"
            >
              {i18n.translate('xpack.digitalExperience.reports.scheduleForm.cancel', {
                defaultMessage: 'Cancel',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButton
              type="submit"
              form={formId}
              fill
              isLoading={isSaving}
              disabled={
                isLoadingConnectors ||
                Boolean(connectorsError) ||
                schedulesAvailable === false ||
                channels.some((channel) => !isChannelUsable(channelConnectors[channel]))
              }
              data-test-subj="digitalExperienceScheduleReportSave"
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SAVE_SCHEDULED_REPORT,
                element: REPORTS_EBT_ELEMENTS.SCHEDULED_REPORT_SAVE,
              })}
            >
              {isEditing
                ? i18n.translate('xpack.digitalExperience.reports.scheduleForm.saveChanges', {
                    defaultMessage: 'Save changes',
                  })
                : i18n.translate('xpack.digitalExperience.reports.scheduleForm.createAction', {
                    defaultMessage: 'Schedule report',
                  })}
            </EuiButton>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutFooter>
    </EuiFlyout>
  );
}
