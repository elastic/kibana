/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';
import type { FC, MouseEvent } from 'react';
import React, { useCallback, useMemo, useState } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiImage,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { layoutRowOrStackCss } from '@kbn/css-utils/public/layout_css';
import { KibanaPageTemplate } from '@kbn/shared-ux-page-kibana-template';
import { FormattedMessage } from '@kbn/i18n-react';
import { METRIC_TYPE } from '@kbn/analytics';
import type { ApplicationStart } from '@kbn/core/public';
import { hasActiveModifierKey } from '@kbn/shared-ux-utility';
import { MoveData } from '../move_data';
import { SetupCloudConnect, CalloutSkeleton } from '../setup_cloud_connect';
import { createAppNavigationHandler } from '../app_navigation_handler';
import { getServices } from '../../kibana_services';

const getAddDataHref = (tab: 'sampleData' | 'fileDataViz'): string => {
  const params = new URLSearchParams({ returnAppId: 'home', returnPath: '#/' });
  return `#/tutorial_directory/${tab}?${params.toString()}`;
};

const useNoAddIntegrationsModal = () => false;

interface Props {
  addBasePath: (path: string) => string;
  application: ApplicationStart;
  isDarkMode: boolean;
  isCloudEnabled: boolean;
}

export const AddData: FC<Props> = ({ addBasePath, application, isDarkMode, isCloudEnabled }) => {
  const { trackUiMetric, addDataService, notifications } = getServices();
  const { euiTheme } = useEuiTheme();

  // Check cloud connect status
  const useCloudConnectStatus = useMemo(
    () => addDataService.getCloudConnectStatusHook(),
    [addDataService]
  );
  const { isLoading: isCloudConnectStatusLoading, isCloudConnected: isAlreadyConnected } =
    useCloudConnectStatus();

  // Fleet registers the Add integration modal, behind its feature flag.
  const addIntegrationsModal = useMemo(
    () => addDataService.getAddIntegrationsModal(),
    [addDataService]
  );
  const useIsAddIntegrationsModalEnabled =
    addIntegrationsModal?.useIsEnabled ?? useNoAddIntegrationsModal;
  const isAddIntegrationsModalEnabled = useIsAddIntegrationsModalEnabled();
  const [isAddIntegrationsModalOpen, setIsAddIntegrationsModalOpen] = useState(false);
  const closeAddIntegrationsModal = useCallback(() => setIsAddIntegrationsModalOpen(false), []);
  // Set while a picked integration opens, so the button shows progress and can't reopen the modal.
  const [isAddIntegrationsNavigating, setIsAddIntegrationsNavigating] = useState(false);

  const canAccessIntegrations = application.capabilities.navLinks.integrations;
  const hideAnnouncements = !notifications.tours.isEnabled();
  const hasCloudConnectPermission = Boolean(
    application.capabilities.cloudConnect?.show || application.capabilities.cloudConnect?.configure
  );
  const shouldShowCloudConnectCallout =
    hasCloudConnectPermission && !isAlreadyConnected && !hideAnnouncements;
  const narrowCloudConnectColumn =
    !isCloudEnabled && !isCloudConnectStatusLoading && shouldShowCloudConnectCallout;
  if (canAccessIntegrations) {
    return (
      <KibanaPageTemplate.Section
        bottomBorder
        paddingSize="xl"
        aria-labelledby="homeDataAdd__title"
      >
        <div
          css={[
            layoutRowOrStackCss({
              threshold: rowThreshold,
              gap: euiTheme.size.l,
              align: 'end',
            }),
            addDataRowContainer,
          ]}
        >
          <div>
            <EuiTitle size="s">
              <h2 id="homeDataAdd__title">
                <FormattedMessage
                  id="home.addData.sectionTitle"
                  defaultMessage="Get started by adding integrations"
                />
              </h2>
            </EuiTitle>

            <EuiSpacer />

            <EuiText>
              <p>
                <FormattedMessage
                  id="home.addData.text"
                  defaultMessage="To start working with your data, use one of our many ingest options. Collect data from an app or service, or upload a file. If you're not ready to use your own data, play with a sample data set."
                />
              </p>
            </EuiText>

            <EuiSpacer />

            <div css={layoutRowOrStackCss({ threshold: '36rem', gap: euiTheme.size.m })}>
              {/* eslint-disable-next-line @elastic/eui/href-or-on-click */}
              <EuiButton
                data-test-subj="homeAddData"
                fill={false}
                href={addBasePath('/app/integrations/browse')}
                iconType="plusCircle"
                isLoading={isAddIntegrationsNavigating}
                isDisabled={isAddIntegrationsNavigating}
                onClick={(event: MouseEvent) => {
                  if (hasActiveModifierKey(event)) return;
                  trackUiMetric(METRIC_TYPE.CLICK, 'home_tutorial_directory');
                  if (isAddIntegrationsModalEnabled) {
                    event.preventDefault();
                    setIsAddIntegrationsModalOpen(true);
                    return;
                  }
                  createAppNavigationHandler('/app/integrations/browse')(event);
                }}
              >
                <FormattedMessage
                  id="home.addData.addDataButtonLabel"
                  defaultMessage="Add integrations"
                />
              </EuiButton>

              <EuiButtonEmpty
                data-test-subj="addSampleData"
                href={addBasePath(getAddDataHref('sampleData'))}
                iconType="documents"
              >
                <FormattedMessage
                  id="home.addData.sampleDataButtonLabel"
                  defaultMessage="Try sample data"
                />
              </EuiButtonEmpty>

              <EuiButtonEmpty
                data-test-subj="uploadFile"
                href={addBasePath(getAddDataHref('fileDataViz'))}
                iconType="download"
              >
                <FormattedMessage
                  id="home.addData.uploadFileButtonLabel"
                  defaultMessage="Upload a file"
                />
              </EuiButtonEmpty>
            </div>
            {addIntegrationsModal &&
              isAddIntegrationsModalEnabled &&
              isAddIntegrationsModalOpen && (
                <addIntegrationsModal.Component
                  onClose={closeAddIntegrationsModal}
                  onNavigatingChange={setIsAddIntegrationsNavigating}
                />
              )}
          </div>

          <div css={narrowCloudConnectColumn ? cloudConnectColumn : undefined}>
            {!isCloudEnabled ? (
              hasCloudConnectPermission ? (
                isCloudConnectStatusLoading ? (
                  <CalloutSkeleton />
                ) : shouldShowCloudConnectCallout ? (
                  <SetupCloudConnect application={application} />
                ) : (
                  <MoveData addBasePath={addBasePath} />
                )
              ) : (
                <MoveData addBasePath={addBasePath} />
              )
            ) : (
              <EuiImage
                alt={i18n.translate('home.addData.illustration.alt.text', {
                  defaultMessage: 'Illustration of Elastic data integrations',
                })}
                wrapperProps={{ css: { display: 'block' } }}
                src={
                  addBasePath('/plugins/kibanaReact/assets/') +
                  (isDarkMode
                    ? 'illustration_integrations_darkmode.svg'
                    : 'illustration_integrations_lightmode.svg')
                }
              />
            )}
          </div>
        </div>
      </KibanaPageTemplate.Section>
    );
  } else {
    return null;
  }
};

const rowThreshold = '50rem';

const addDataRowContainer = css({
  containerType: 'inline-size',
});

// Half the row minus 10% is 45% of the row. Only while the columns sit side by side.
const cloudConnectColumn = css({
  [`@container (min-width: ${rowThreshold})`]: {
    maxInlineSize: '45%',
  },
});
