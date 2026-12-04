/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButtonEmpty,
  EuiDescribedFormGroup,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormLabel,
  EuiLoadingSpinner,
  EuiSwitch,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import type { CoreStart } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import {
  DISABLED_NAMESPACES_KEY,
  NOTIFICATION_CENTER_UI_ENABLED_DEFAULT,
  NOTIFICATION_CENTER_UI_ENABLED_FLAG,
  NOTIFICATION_NAMESPACES,
  NOTIFICATION_REGISTRY,
  disabledNamespacesSchema,
} from '@kbn/notification-center-plugin/common';
import { KbnDangerCallout } from '@kbn/ui-callout';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { canShowNotificationCenter } from './visibility';

const toError = (error: unknown): Error =>
  error instanceof Error
    ? error
    : new Error(
        i18n.translate('xpack.notificationCenterUi.settings.requestFailedErrorMessage', {
          defaultMessage: 'Notification settings request failed.',
        })
      );

/**
 * Per-namespace switches on the user settings page.
 * A switch that is on delivers that namespace. Turning it off stores the namespace
 * in `core.userStorage`, and the list and unread count leave it out.
 */
export const NotificationSettings = () => {
  const { euiTheme } = useEuiTheme();
  const { services } = useKibana<CoreStart>();
  const uiEnabled = services.featureFlags.useBooleanValue(
    NOTIFICATION_CENTER_UI_ENABLED_FLAG,
    NOTIFICATION_CENTER_UI_ENABLED_DEFAULT
  );
  const visible =
    uiEnabled &&
    canShowNotificationCenter(services.application.capabilities) &&
    services.userStorage.isAvailable();

  const [disabled, setDisabled] = useState<string[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  useEffect(() => {
    if (!visible) {
      return;
    }
    let cancelled = false;
    setDisabled(null);
    setLoadFailed(false);
    services.userStorage
      .get<string[]>(DISABLED_NAMESPACES_KEY, [])
      .then((value) => {
        if (cancelled) {
          return;
        }
        const parsed = disabledNamespacesSchema.safeParse(value ?? []);
        setDisabled(parsed.success ? parsed.data : []);
      })
      .catch((error: unknown) => {
        if (cancelled) {
          return;
        }
        setLoadFailed(true);
        services.notifications.toasts.addError(toError(error), {
          title: i18n.translate('xpack.notificationCenterUi.settings.loadErrorTitle', {
            defaultMessage: 'Notification settings could not be loaded.',
          }),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [services.notifications, services.userStorage, visible]);

  const persist = useCallback(
    async (next: string[]) => {
      if (savingRef.current) {
        return;
      }
      savingRef.current = true;
      const previous = disabled;
      setDisabled(next);
      setSaving(true);
      try {
        const stored = await services.userStorage.set(DISABLED_NAMESPACES_KEY, next);
        const parsed = disabledNamespacesSchema.safeParse(stored);
        setDisabled(parsed.success ? parsed.data : next);
      } catch (error) {
        setDisabled(previous);
        services.notifications.toasts.addError(toError(error), {
          title: i18n.translate('xpack.notificationCenterUi.settings.saveErrorTitle', {
            defaultMessage: 'Notification settings could not be saved.',
          }),
        });
      } finally {
        savingRef.current = false;
        setSaving(false);
      }
    },
    [disabled, services.notifications.toasts, services.userStorage]
  );

  if (!visible) {
    return null;
  }

  const sectionCss = css`
    margin-block-start: ${euiTheme.size.l};
  `;
  const headerCss = css`
    padding-bottom: ${euiTheme.size.s};
    border-bottom: ${euiTheme.border.thin};
  `;
  const listCss = css`
    list-style: none;
    margin: 0;
    padding: 0;
  `;
  const rowCss = css`
    display: flex;
    align-items: center;
    padding-block: ${euiTheme.size.m};
    border-bottom: ${euiTheme.border.thin};
  `;

  const allDisabled =
    disabled !== null && NOTIFICATION_NAMESPACES.every((namespace) => disabled.includes(namespace));

  return (
    <div css={sectionCss}>
      <EuiDescribedFormGroup
        fullWidth
        data-test-subj="notificationSettings"
        fieldFlexItemProps={{ style: { alignSelf: 'flex-start' } }}
        title={
          <h2>
            <FormattedMessage
              id="xpack.notificationCenterUi.settings.title"
              defaultMessage="Notification settings"
            />
          </h2>
        }
        description={
          <FormattedMessage
            id="xpack.notificationCenterUi.settings.description"
            defaultMessage="Select which groups of notifications you want to disable. You can always change that back."
          />
        }
      >
        {loadFailed ? (
          <KbnDangerCallout
            announceOnMount={false}
            data-test-subj="notificationSettingsError"
            title={i18n.translate('xpack.notificationCenterUi.settings.loadErrorCalloutTitle', {
              defaultMessage: 'Notification settings could not be loaded.',
            })}
          />
        ) : disabled === null ? (
          <EuiLoadingSpinner size="m" data-test-subj="notificationSettingsLoading" />
        ) : (
          <>
            <div css={headerCss}>
              <EuiFlexGroup alignItems="center" gutterSize="s" justifyContent="spaceBetween">
                <EuiFlexItem grow={false}>
                  <EuiFormLabel type="span">
                    <FormattedMessage
                      id="xpack.notificationCenterUi.settings.featureColumnLabel"
                      defaultMessage="Feature"
                    />
                  </EuiFormLabel>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiButtonEmpty
                    size="s"
                    color="primary"
                    flush="right"
                    onClick={() => {
                      void persist([...NOTIFICATION_NAMESPACES]);
                    }}
                    isDisabled={saving || allDisabled}
                    data-test-subj="notificationSettingsDisableAll"
                  >
                    <FormattedMessage
                      id="xpack.notificationCenterUi.settings.disableAllButton"
                      defaultMessage="Disable all"
                    />
                  </EuiButtonEmpty>
                </EuiFlexItem>
              </EuiFlexGroup>
            </div>
            <ul
              css={listCss}
              aria-label={i18n.translate(
                'xpack.notificationCenterUi.settings.featureListAriaLabel',
                {
                  defaultMessage: 'Notification features',
                }
              )}
            >
              {NOTIFICATION_NAMESPACES.map((namespace) => {
                const enabled = !disabled.includes(namespace);
                return (
                  <li key={namespace} css={rowCss}>
                    <EuiSwitch
                      label={NOTIFICATION_REGISTRY[namespace].pretty_name}
                      checked={enabled}
                      disabled={saving}
                      data-test-subj={`notificationSettingsToggle-${namespace}`}
                      onChange={(event) => {
                        const next = event.target.checked
                          ? disabled.filter((id) => id !== namespace)
                          : [...disabled, namespace];
                        void persist(next);
                      }}
                    />
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </EuiDescribedFormGroup>
    </div>
  );
};
