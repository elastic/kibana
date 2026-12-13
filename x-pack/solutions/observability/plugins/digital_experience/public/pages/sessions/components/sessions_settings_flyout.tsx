/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState, type ComponentProps } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiCode,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiForm,
  EuiFieldNumber,
  EuiFormRow,
  EuiHorizontalRule,
  EuiSelect,
  EuiSwitch,
  EuiSkeletonText,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { useAbortableAsync } from '@kbn/react-hooks';
import { KbnDangerCallout, KbnInfoCallout } from '@kbn/ui-callout';
import {
  SESSIONS_MAX_CONCURRENCY,
  SESSIONS_MAX_RETENTION_DAYS,
  SESSIONS_MIN_RETENTION_DAYS,
  sameSessionsRetention,
  timeValueSeconds,
  validateSessionsRetentionDays,
  type SessionsSettings,
  type SessionsSettingsResponse,
} from '../../../../common/sessions';
import { LoadErrorPrompt } from '../../../components/load_error_prompt';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, SESSIONS_EBT_ELEMENTS } from '../../../ebt_constants';
import { useApiClient } from '../../../hooks/use_api_client';
import { httpErrorMessage } from '../../../utils/http_error_message';
import { TurnOffSessionsButton } from './turn_off_sessions_button';

/** The frequencies offered, with kibana.yml's and the current one when they differ. */
const FREQUENCY_CHOICES = ['30s', '1m', '2m', '5m', '15m', '1h'] as const;

const CONFIG_KEY = 'xpack.digital_experience.sessions';

const TITLE = i18n.translate('xpack.digitalExperience.sessions.settings.title', {
  defaultMessage: 'Session summaries settings',
});

const CANCEL_LABEL = i18n.translate('xpack.digitalExperience.sessions.settings.cancel', {
  defaultMessage: 'Cancel',
});

const withDefault = (label: string): string =>
  i18n.translate('xpack.digitalExperience.sessions.settings.defaultOption', {
    defaultMessage: '{label} (default)',
    values: { label },
  });

/** How often a frequency runs, e.g. "Every 5 minutes". */
export const frequencyLabel = (frequency: string): string => {
  const seconds = timeValueSeconds(frequency) ?? 0;
  if (seconds > 0 && seconds % 3600 === 0) {
    return i18n.translate('xpack.digitalExperience.sessions.settings.frequencyHours', {
      defaultMessage: '{hours, plural, one {Every hour} other {Every # hours}}',
      values: { hours: seconds / 3600 },
    });
  }
  if (seconds > 0 && seconds % 60 === 0) {
    return i18n.translate('xpack.digitalExperience.sessions.settings.frequencyMinutes', {
      defaultMessage: '{minutes, plural, one {Every minute} other {Every # minutes}}',
      values: { minutes: seconds / 60 },
    });
  }
  return i18n.translate('xpack.digitalExperience.sessions.settings.frequencySeconds', {
    defaultMessage: '{seconds, plural, one {Every second} other {Every # seconds}}',
    values: { seconds },
  });
};

const sameFrequency = (a: string, b: string): boolean =>
  timeValueSeconds(a) === timeValueSeconds(b);

/**
 * The frequencies to pick from, shortest first, one per duration: the usual ones, the current one
 * and kibana.yml's, written as kibana.yml writes it.
 */
const frequencyOptions = ({ settings, defaults }: SessionsSettingsResponse) => {
  const bySeconds = new Map<number, string>();
  [...FREQUENCY_CHOICES, settings.frequency, defaults.frequency].forEach((value) =>
    bySeconds.set(timeValueSeconds(value) ?? 0, value)
  );
  return [...bySeconds.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, value]) => ({
      value,
      text: sameFrequency(value, defaults.frequency)
        ? withDefault(frequencyLabel(value))
        : frequencyLabel(value),
    }));
};

const concurrencyOptions = ({ defaults }: SessionsSettingsResponse) =>
  Array.from({ length: SESSIONS_MAX_CONCURRENCY }, (_, index) => {
    const queries = index + 1;
    const label = i18n.translate('xpack.digitalExperience.sessions.settings.concurrencyOption', {
      defaultMessage: '{queries, plural, one {# query at a time} other {# queries at a time}}',
      values: { queries },
    });
    return {
      value: String(queries),
      text: queries === defaults.concurrency ? withDefault(label) : label,
    };
  });

const toSavedSettings = (
  { frequency, concurrency, retention }: SessionsSettings,
  defaults: SessionsSettings
): Partial<SessionsSettings> => ({
  ...(sameFrequency(frequency, defaults.frequency) ? {} : { frequency }),
  ...(concurrency === defaults.concurrency ? {} : { concurrency }),
  ...(sameSessionsRetention(retention, defaults.retention) ? {} : { retention }),
});

const CancelButton = ({ onClose }: { onClose: () => void }) => (
  <EuiButtonEmpty
    onClick={onClose}
    data-test-subj="digitalExperienceSessionsSettingsCancel"
    {...getEbtProps({
      action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CANCEL_SESSIONS_SETTINGS,
      element: SESSIONS_EBT_ELEMENTS.SETTINGS_CANCEL,
    })}
  >
    {CANCEL_LABEL}
  </EuiButtonEmpty>
);

type TurnOffProps = ComponentProps<typeof TurnOffSessionsButton>;

/** Turning sessions off, which reaches as far as the settings: every application in every space. */
const TurnOffSessionsSection = (turnOff: TurnOffProps) => (
  <>
    <EuiHorizontalRule margin="l" />
    <EuiTitle size="xs">
      <h3>
        {i18n.translate('xpack.digitalExperience.sessions.settings.turnOffTitle', {
          defaultMessage: 'Turn sessions off',
        })}
      </h3>
    </EuiTitle>
    <EuiSpacer size="s" />
    <EuiText size="s" color="subdued">
      <p>
        {i18n.translate('xpack.digitalExperience.sessions.settings.turnOffDescription', {
          defaultMessage:
            'Stops building sessions for every application in every space. The sessions built so far are kept, and the Sessions tab can turn them back on.',
        })}
      </p>
    </EuiText>
    <EuiSpacer size="m" />
    <TurnOffSessionsButton {...turnOff} />
  </>
);

function SessionsSettingsForm({
  loaded,
  turnOff,
  onClose,
  onSaved,
}: {
  loaded: SessionsSettingsResponse;
  turnOff: TurnOffProps | undefined;
  onClose: () => void;
  onSaved: (response: SessionsSettingsResponse) => void;
}) {
  const apiClient = useApiClient();
  const { settings, defaults } = loaded;
  const options = frequencyOptions(loaded);
  // The option of a frequency, which may be written another way, e.g. 60s for 1m.
  const asOption = ({ frequency, concurrency, retention }: SessionsSettings): SessionsSettings => ({
    frequency: options.find(({ value }) => sameFrequency(value, frequency))?.value ?? frequency,
    concurrency,
    retention,
  });
  const [draft, setDraft] = useState<SessionsSettings>(() => asOption(settings));
  const [fingerprintIngest, setFingerprintIngest] = useState(loaded.fingerprintIngest);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<Error>();
  const fingerprintChanged =
    loaded.fingerprintIngest !== undefined && fingerprintIngest !== loaded.fingerprintIngest;
  const isDirty =
    fingerprintChanged ||
    !sameFrequency(draft.frequency, settings.frequency) ||
    draft.concurrency !== settings.concurrency ||
    !sameSessionsRetention(draft.retention, settings.retention);
  // Empty reads as NaN rather than 0, so the field can be cleared to type another number.
  const retentionDaysInvalid =
    draft.retention.enabled &&
    validateSessionsRetentionDays(draft.retention.periodDays) !== undefined;
  const isDefault =
    sameFrequency(draft.frequency, defaults.frequency) &&
    draft.concurrency === defaults.concurrency &&
    sameSessionsRetention(draft.retention, defaults.retention);

  const save = async () => {
    setSaving(true);
    setSaveError(undefined);
    try {
      onSaved(
        await apiClient.fetch('PUT /internal/digital_experience/sessions/settings', {
          params: {
            body: {
              ...toSavedSettings(draft, defaults),
              ...(fingerprintChanged ? { fingerprintIngest } : {}),
            },
          },
        })
      );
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
          title={i18n.translate('xpack.digitalExperience.sessions.settings.scopeTitle', {
            defaultMessage: 'Applies to every space',
          })}
          text={
            <FormattedMessage
              id="xpack.digitalExperience.sessions.settings.scopeDescription"
              defaultMessage="Frequency, concurrency, and retention override the defaults from the Kibana configuration ({configKey}). They apply from the next run of the tasks that build the summaries."
              values={{ configKey: <EuiCode>{CONFIG_KEY}</EuiCode> }}
            />
          }
        />
        <EuiSpacer size="l" />
        {saveError && (
          <>
            <KbnDangerCallout
              data-test-subj="digitalExperienceSessionsSettingsSaveError"
              announceOnMount
              size="s"
              title={i18n.translate('xpack.digitalExperience.sessions.settings.saveErrorTitle', {
                defaultMessage: 'Could not save the settings',
              })}
              text={httpErrorMessage(saveError)}
            />
            <EuiSpacer size="m" />
          </>
        )}
        <EuiForm component="form" onSubmit={(event) => event.preventDefault()} fullWidth>
          <EuiFormRow
            label={i18n.translate('xpack.digitalExperience.sessions.settings.frequencyLabel', {
              defaultMessage: 'Update frequency',
            })}
            helpText={i18n.translate('xpack.digitalExperience.sessions.settings.frequencyHelp', {
              defaultMessage:
                'How often sessions with new events are summarized again. Each run rebuilds every active session, so a longer interval is cheaper, but the sessions list is that much further behind.',
            })}
          >
            <EuiSelect
              data-test-subj="digitalExperienceSessionsSettingsFrequency"
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CHANGE_SESSIONS_SETTING,
                element: SESSIONS_EBT_ELEMENTS.SETTINGS_FREQUENCY,
              })}
              options={options}
              value={draft.frequency}
              onChange={(event) => setDraft({ ...draft, frequency: event.target.value })}
            />
          </EuiFormRow>
          <EuiFormRow
            label={i18n.translate('xpack.digitalExperience.sessions.settings.concurrencyLabel', {
              defaultMessage: 'Summary queries at once',
            })}
            helpText={i18n.translate('xpack.digitalExperience.sessions.settings.concurrencyHelp', {
              defaultMessage:
                'Each query summarizes up to 5,000 sessions. More at once finish busy runs sooner, for more Elasticsearch CPU and memory and up to about 20 MB more Kibana memory each. With about 300,000 changed sessions a minute, 4 instead of 2 cut a run from about 106 to 77 seconds.',
            })}
          >
            <EuiSelect
              data-test-subj="digitalExperienceSessionsSettingsConcurrency"
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CHANGE_SESSIONS_SETTING,
                element: SESSIONS_EBT_ELEMENTS.SETTINGS_CONCURRENCY,
              })}
              options={concurrencyOptions(loaded)}
              value={String(draft.concurrency)}
              onChange={(event) => setDraft({ ...draft, concurrency: Number(event.target.value) })}
            />
          </EuiFormRow>
          <EuiHorizontalRule margin="m" />
          <EuiFormRow
            label={i18n.translate('xpack.digitalExperience.sessions.settings.retentionLabel', {
              defaultMessage: 'Delete old sessions',
            })}
            helpText={i18n.translate('xpack.digitalExperience.sessions.settings.retentionHelp', {
              defaultMessage:
                'Off by default, so sessions are kept until you turn this on. Turn it on to delete the sessions that ended longest ago.',
            })}
          >
            <EuiSwitch
              data-test-subj="digitalExperienceSessionsSettingsRetentionEnabled"
              label={i18n.translate('xpack.digitalExperience.sessions.settings.retentionSwitch', {
                defaultMessage: 'Delete sessions older than a set period',
              })}
              checked={draft.retention.enabled}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  retention: {
                    enabled: event.target.checked,
                    // A period that is empty or out of range is not shown once this is off, and
                    // the route turns one down whether or not it deletes, so it goes back to the
                    // one in force rather than leaving a save that can only fail.
                    periodDays:
                      validateSessionsRetentionDays(draft.retention.periodDays) === undefined
                        ? draft.retention.periodDays
                        : settings.retention.periodDays,
                  },
                })
              }
            />
          </EuiFormRow>
          {draft.retention.enabled && (
            <EuiFormRow
              label={i18n.translate(
                'xpack.digitalExperience.sessions.settings.retentionDaysLabel',
                {
                  defaultMessage: 'Keep sessions for',
                }
              )}
              helpText={i18n.translate(
                'xpack.digitalExperience.sessions.settings.retentionDaysHelp',
                {
                  defaultMessage:
                    'Sessions are deleted a week at a time, so a session may be kept a few days longer than this.',
                }
              )}
              isInvalid={retentionDaysInvalid}
              error={i18n.translate(
                'xpack.digitalExperience.sessions.settings.retentionDaysError',
                {
                  defaultMessage: 'Enter a whole number of days between {min} and {max}.',
                  values: { min: SESSIONS_MIN_RETENTION_DAYS, max: SESSIONS_MAX_RETENTION_DAYS },
                }
              )}
            >
              <EuiFieldNumber
                data-test-subj="digitalExperienceSessionsSettingsRetentionDays"
                min={SESSIONS_MIN_RETENTION_DAYS}
                max={SESSIONS_MAX_RETENTION_DAYS}
                isInvalid={retentionDaysInvalid}
                value={Number.isNaN(draft.retention.periodDays) ? '' : draft.retention.periodDays}
                append={i18n.translate('xpack.digitalExperience.sessions.settings.retentionDays', {
                  defaultMessage: 'days',
                })}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    retention: {
                      ...draft.retention,
                      periodDays: event.target.value === '' ? NaN : Number(event.target.value),
                    },
                  })
                }
              />
            </EuiFormRow>
          )}
        </EuiForm>
        <EuiSpacer size="m" />
        <EuiButtonEmpty
          size="s"
          flush="left"
          iconType="refresh"
          isDisabled={isDefault}
          onClick={() => setDraft(asOption(defaults))}
          data-test-subj="digitalExperienceSessionsSettingsUseDefaults"
          {...getEbtProps({
            action: DIGITAL_EXPERIENCE_EBT_ACTIONS.RESET_SESSIONS_SETTINGS,
            element: SESSIONS_EBT_ELEMENTS.SETTINGS_DEFAULTS,
          })}
        >
          {i18n.translate('xpack.digitalExperience.sessions.settings.useDefaults', {
            defaultMessage: 'Use default settings',
          })}
        </EuiButtonEmpty>
        <EuiHorizontalRule margin="l" />
        <EuiFormRow
          fullWidth
          helpText={
            <>
              <FormattedMessage
                id="xpack.digitalExperience.sessions.settings.fingerprintIngestHelp"
                defaultMessage="When enabled, the {pipeline} ingest pipeline adds fingerprints to new browser errors in all spaces. Missing fingerprints are calculated at query time."
                values={{ pipeline: <EuiCode>logs@custom</EuiCode> }}
              />
              {loaded.fingerprintIngest === undefined && (
                <div>
                  <FormattedMessage
                    id="xpack.digitalExperience.sessions.settings.fingerprintIngestUnavailable"
                    defaultMessage="This setting requires the {privilege} privilege and an existing versioned {pipeline} pipeline that is not managed. Contact your Elasticsearch administrator."
                    values={{
                      privilege: <EuiCode>manage_pipeline</EuiCode>,
                      pipeline: <EuiCode>logs@custom</EuiCode>,
                    }}
                  />
                </div>
              )}
            </>
          }
        >
          <EuiSwitch
            data-test-subj="digitalExperienceSessionsSettingsFingerprintIngest"
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CHANGE_SESSIONS_SETTING,
              element: SESSIONS_EBT_ELEMENTS.SETTINGS_FINGERPRINT_INGEST,
            })}
            label={i18n.translate(
              'xpack.digitalExperience.sessions.settings.fingerprintIngestSwitch',
              {
                defaultMessage: 'Fingerprint JavaScript errors at ingest',
              }
            )}
            checked={fingerprintIngest ?? false}
            disabled={loaded.fingerprintIngest === undefined}
            onChange={(event) => setFingerprintIngest(event.target.checked)}
          />
        </EuiFormRow>
        {turnOff && <TurnOffSessionsSection {...turnOff} />}
      </EuiFlyoutBody>
      <EuiFlyoutFooter>
        <EuiFlexGroup justifyContent="spaceBetween" responsive={false}>
          <EuiFlexItem grow={false}>
            <CancelButton onClose={onClose} />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButton
              fill
              isDisabled={!isDirty || retentionDaysInvalid}
              isLoading={saving}
              onClick={save}
              data-test-subj="digitalExperienceSessionsSettingsSave"
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SAVE_SESSIONS_SETTINGS,
                element: SESSIONS_EBT_ELEMENTS.SETTINGS_SAVE,
              })}
            >
              {i18n.translate('xpack.digitalExperience.sessions.settings.save', {
                defaultMessage: 'Save settings',
              })}
            </EuiButton>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutFooter>
    </>
  );
}

/**
 * How often the session summaries are built, and with how many queries at once, and, with
 * `turnOff`, turning sessions off.
 */
export function SessionsSettingsFlyout({
  turnOff,
  onClose,
  onSaved,
}: {
  /** Offers turning sessions off; left out while they're off. */
  turnOff?: TurnOffProps;
  onClose: () => void;
  onSaved: (response: SessionsSettingsResponse) => void;
}) {
  const apiClient = useApiClient();
  const titleId = useGeneratedHtmlId({ prefix: 'digitalExperienceSessionsSettings' });
  const {
    value: loaded,
    error,
    refresh,
  } = useAbortableAsync(
    ({ signal }) =>
      apiClient.fetch('GET /internal/digital_experience/sessions/settings', { signal }),
    [apiClient]
  );

  const renderBody = () => {
    if (loaded) {
      return (
        <SessionsSettingsForm
          loaded={loaded}
          turnOff={turnOff}
          onClose={onClose}
          onSaved={onSaved}
        />
      );
    }
    return (
      <>
        <EuiFlyoutBody>
          {error ? (
            <LoadErrorPrompt
              data-test-subj="digitalExperienceSessionsSettingsError"
              retryDataTestSubj="digitalExperienceSessionsSettingsRetry"
              retryEbtElement={SESSIONS_EBT_ELEMENTS.SETTINGS_RETRY}
              title={i18n.translate('xpack.digitalExperience.sessions.settings.loadErrorTitle', {
                defaultMessage: 'Could not load the settings',
              })}
              error={error}
              onRetry={refresh}
            />
          ) : (
            <EuiSkeletonText
              lines={6}
              isLoading
              data-test-subj="digitalExperienceSessionsSettingsLoading"
            />
          )}
        </EuiFlyoutBody>
        <EuiFlyoutFooter>
          <CancelButton onClose={onClose} />
        </EuiFlyoutFooter>
      </>
    );
  };

  return (
    <EuiFlyout
      onClose={onClose}
      // Wide enough for the configuration key and the help text, without stretching the fields.
      size="m"
      maxWidth={600}
      ownFocus
      aria-labelledby={titleId}
      data-test-subj="digitalExperienceSessionsSettingsFlyout"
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
