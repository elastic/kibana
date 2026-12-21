/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState, useEffect, useRef } from 'react';
import {
  EuiText,
  EuiSpacer,
  EuiCodeBlock,
  EuiButton,
  EuiCopy,
  EuiFilterGroup,
  EuiFilterButton,
  EuiPopover,
  EuiSelectable,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSwitch,
  EuiIconTip,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { css } from '@emotion/react';
import { KbnWarningCallout } from '@kbn/ui-callout';

import {
  FLEET_CLOUD_SECURITY_POSTURE_KSPM_POLICY_TEMPLATE,
  FLEET_CLOUD_SECURITY_POSTURE_CSPM_POLICY_TEMPLATE,
} from '../../common/constants/epm';
import {
  usePlatform,
  VISIBLE_PLATFORM_OPTIONS,
  EXTENDED_PLATFORM_OPTIONS,
  KUBERNETES_PLATFORM_OPTION,
  FIPS_SUPPORTED_PLATFORMS,
} from '../hooks';
import type { PLATFORM_TYPE } from '../hooks';

import type { CommandsByPlatform } from '../applications/fleet/components/fleet_server_instructions/utils';

import { KubernetesInstructions } from './agent_enrollment_flyout/kubernetes_instructions';
import type { CloudSecurityIntegration } from './agent_enrollment_flyout/types';

interface Props {
  installCommand: CommandsByPlatform;
  /** FIPS-compliant install commands. When provided, a FIPS switch is displayed. */
  fipsInstallCommand?: CommandsByPlatform;
  /** Initial state of the FIPS switch, followed until the user changes the switch. */
  defaultFipsEnabled?: boolean;
  /** Platforms with a FIPS-compliant package. Defaults to FIPS_SUPPORTED_PLATFORMS. */
  fipsSupportedPlatforms?: readonly PLATFORM_TYPE[];
  hasK8sIntegration: boolean;
  cloudSecurityIntegration?: CloudSecurityIntegration | undefined;
  hasK8sIntegrationMultiPage: boolean;
  isManaged?: boolean;
  hasFleetServer?: boolean;
  enrollToken?: string | undefined;
  fullCopyButton?: boolean;
  fleetServerHost?: string;
  onCopy?: () => void;
}

export const PlatformSelector: React.FunctionComponent<Props> = ({
  installCommand,
  fipsInstallCommand,
  defaultFipsEnabled = false,
  fipsSupportedPlatforms = FIPS_SUPPORTED_PLATFORMS,
  hasK8sIntegration,
  cloudSecurityIntegration,
  hasK8sIntegrationMultiPage,
  isManaged,
  enrollToken,
  hasFleetServer,
  fleetServerHost,
  fullCopyButton,
  onCopy,
}) => {
  const { platform, setPlatform } = usePlatform();
  const [showExtendedPlatforms, setShowExtendedPlatforms] = useState(false);
  const [isFipsSelected, setIsFipsSelected] = useState(defaultFipsEnabled);
  const hasUserChangedFips = useRef(false);

  // The default can change after the first render (e.g. once the policy loads): follow it until
  // the user has made an explicit choice, then keep the user's choice.
  useEffect(() => {
    if (!hasUserChangedFips.current) {
      setIsFipsSelected(defaultFipsEnabled);
    }
  }, [defaultFipsEnabled]);

  const onFipsChange = (checked: boolean) => {
    hasUserChangedFips.current = true;
    setIsFipsSelected(checked);
  };

  // The multipage Kubernetes flow hides the platform selector, so FIPS can't be turned off there.
  // With no FIPS-capable platform (e.g. a policy with Cloudbeat inputs), FIPS isn't offered at all.
  const showFipsSwitch =
    fipsInstallCommand !== undefined &&
    !hasK8sIntegrationMultiPage &&
    fipsSupportedPlatforms.length > 0;
  const isFips = showFipsSwitch && isFipsSelected;
  const isDisabledForFips = (platformType: PLATFORM_TYPE): boolean =>
    isFips && !fipsSupportedPlatforms.includes(platformType);
  const isPlatformUnavailableForFips = isDisabledForFips(platform);
  // `fipsInstallCommand` is always defined when `isFips` is true; checked again for type narrowing.
  const currentInstallCommand = isFips && fipsInstallCommand ? fipsInstallCommand : installCommand;

  useEffect(() => {
    if (
      hasK8sIntegration ||
      (cloudSecurityIntegration?.integrationType ===
        FLEET_CLOUD_SECURITY_POSTURE_KSPM_POLICY_TEMPLATE &&
        isManaged)
    ) {
      setPlatform('kubernetes');
    }
  }, [hasK8sIntegration, cloudSecurityIntegration, isManaged, setPlatform]);

  // Show K8 as a platform option if policy has K8s integration or is managed
  const showK8 = !hasFleetServer && (isManaged || hasK8sIntegration);
  const extendedPlatformOptions = [
    ...(showK8 ? [KUBERNETES_PLATFORM_OPTION] : []),
    // Callers may only build commands for some platforms (e.g. Fleet Server): hide the others.
    ...EXTENDED_PLATFORM_OPTIONS.filter((option) => installCommand[option.id] !== undefined),
  ];
  const extendedPlatforms = extendedPlatformOptions.map((option) => option.id);
  const platformLabel =
    [...VISIBLE_PLATFORM_OPTIONS, ...extendedPlatformOptions].find(
      (option) => option.id === platform
    )?.label ?? platform;

  const [copyButtonClicked, setCopyButtonClicked] = useState(false);

  const systemPackageCallout = (
    <KbnWarningCallout
      title={i18n.translate('xpack.fleet.enrollmentInstructions.callout', {
        defaultMessage:
          'We recommend using the installers (TAR/ZIP) over system packages (RPM/DEB) because they provide the ability to upgrade your agent with Fleet.',
      })}
    />
  );

  const k8sCallout = (
    <KbnWarningCallout
      title={i18n.translate('xpack.fleet.enrollmentInstructions.k8sCallout', {
        defaultMessage:
          'We recommend adding the Kubernetes integration to your agent policy in order to get useful metrics and logs from your Kubernetes clusters.',
      })}
    />
  );

  const k8sCSPMCallout = (
    <KbnWarningCallout
      title={i18n.translate('xpack.fleet.enrollmentInstructions.placeHolderCallout', {
        defaultMessage:
          'We strongly advise against deploying CSPM within a Kubernetes cluster. Doing so may lead to redundant data fetching, which can cause increased consumption costs within your Elastic account and potentially trigger API rate limiting in your cloud account(s).',
      })}
    />
  );

  const macCallout = (
    <KbnWarningCallout
      title={i18n.translate('xpack.fleet.enrollmentInstructions.macCallout', {
        defaultMessage:
          'We recommend against deploying this integration within Mac as it is currently not being supported.',
      })}
    />
  );

  const noFipsPackageLabel = i18n.translate('xpack.fleet.enrollmentInstructions.noFipsPackage', {
    defaultMessage: 'No FIPS build',
  });

  const fipsUnavailableCallout = (
    <KbnWarningCallout
      data-test-subj="platformSelectorFipsUnavailableCallout"
      title={i18n.translate('xpack.fleet.enrollmentInstructions.fipsUnavailableCallout', {
        defaultMessage:
          'No FIPS-compliant package is available for {platform}. Turn off the FIPS-compliant agent switch or select another platform.',
        values: { platform: platformLabel },
      })}
    />
  );

  const onTextAreaClick = () => {
    if (onCopy) onCopy();
  };
  const onCopyButtonClick = (copy: () => void) => {
    copy();
    setCopyButtonClicked(true);
    if (onCopy) onCopy();
  };

  return (
    <>
      <>
        {showFipsSwitch && (
          <>
            <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiSwitch
                  label={i18n.translate('xpack.fleet.enrollmentInstructions.fipsSwitchLabel', {
                    defaultMessage: 'FIPS-compliant agent',
                  })}
                  checked={isFipsSelected}
                  onChange={(e) => onFipsChange(e.target.checked)}
                  data-test-subj="platformSelectorFipsSwitch"
                />
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiIconTip
                  type="info"
                  color="subdued"
                  content={i18n.translate('xpack.fleet.enrollmentInstructions.fipsSwitchTooltip', {
                    defaultMessage:
                      'Install the FIPS-compliant Elastic Agent package. Platforms without a FIPS-compliant package are disabled.',
                  })}
                />
              </EuiFlexItem>
            </EuiFlexGroup>
            <EuiSpacer size="m" />
          </>
        )}
        {!hasK8sIntegrationMultiPage && (
          <EuiFilterGroup
            aria-label={i18n.translate('xpack.fleet.agentEnrollment.visiblePlatformSelectorLabel', {
              defaultMessage: 'Platform options',
            })}
          >
            {VISIBLE_PLATFORM_OPTIONS.map((option) => (
              <EuiFilterButton
                key={option.id}
                isToggle
                isSelected={platform === option.id}
                hasActiveFilters={platform === option.id}
                isDisabled={isDisabledForFips(option.id)}
                onClick={() => setPlatform(option.id)}
                data-test-subj={option['data-test-subj']}
              >
                {option.label}
              </EuiFilterButton>
            ))}
            <EuiPopover
              aria-label={i18n.translate('xpack.fleet.agentEnrollment.morePlatformsLabel', {
                defaultMessage: 'More platforms',
              })}
              button={
                <EuiFilterButton
                  iconType="chevronSingleDown"
                  data-test-subj="platformSelectorExtended"
                  onClick={() => setShowExtendedPlatforms(!showExtendedPlatforms)}
                  isSelected={showExtendedPlatforms}
                  hasActiveFilters={extendedPlatforms.includes(platform)}
                  numActiveFilters={extendedPlatforms.includes(platform) ? 1 : 0}
                  aria-label={i18n.translate('xpack.fleet.agentEnrollment.morePlatformsLabel', {
                    defaultMessage: 'More platforms',
                  })}
                  css={css`
                    .euiFilterButton__text {
                      min-inline-size: 0;
                    }
                  `}
                >
                  &hellip;
                </EuiFilterButton>
              }
              isOpen={showExtendedPlatforms}
              closePopover={() => setShowExtendedPlatforms(false)}
              panelPaddingSize="s"
              repositionOnScroll={true}
            >
              <EuiSelectable
                aria-label={i18n.translate(
                  'xpack.fleet.agentEnrollment.extendedPlatformSelectorLabel',
                  {
                    defaultMessage: 'Additional platform options',
                  }
                )}
                singleSelection={true}
                options={extendedPlatformOptions.map((option) => ({
                  key: option.id,
                  label: option.label,
                  checked: platform === option.id ? 'on' : undefined,
                  disabled: isDisabledForFips(option.id),
                  append: isDisabledForFips(option.id) ? (
                    <EuiText size="xs" color="subdued">
                      {noFipsPackageLabel}
                    </EuiText>
                  ) : undefined,
                  'data-test-subj': option['data-test-subj'],
                }))}
                onChange={(_allOptions, _event, option) => {
                  setPlatform(option.key);
                  setShowExtendedPlatforms(false);
                }}
                // Not virtualized, so the list sizes to its (possibly translated) labels.
                listProps={{ onFocusBadge: false, isVirtualized: false }}
              >
                {(list) => list}
              </EuiSelectable>
            </EuiPopover>
          </EuiFilterGroup>
        )}
        <EuiSpacer size="m" />
        {isPlatformUnavailableForFips && (
          <>
            {fipsUnavailableCallout}
            <EuiSpacer size="m" />
          </>
        )}
        {['deb_aarch64', 'deb_x86_64', 'rpm_aarch64', 'rpm_x86_64'].includes(platform) && (
          <>
            {systemPackageCallout}
            <EuiSpacer size="m" />
          </>
        )}
        {['mac_aarch64', 'mac_x86_64'].includes(platform) &&
          (cloudSecurityIntegration?.integrationType ===
            FLEET_CLOUD_SECURITY_POSTURE_CSPM_POLICY_TEMPLATE ||
            cloudSecurityIntegration?.integrationType ===
              FLEET_CLOUD_SECURITY_POSTURE_KSPM_POLICY_TEMPLATE) && (
            <>
              {macCallout}
              <EuiSpacer size="m" />
            </>
          )}
        {platform === 'kubernetes' &&
          cloudSecurityIntegration?.integrationType ===
            FLEET_CLOUD_SECURITY_POSTURE_CSPM_POLICY_TEMPLATE && (
            <>
              {k8sCSPMCallout}
              <EuiSpacer size="m" />
            </>
          )}
        {platform === 'kubernetes' && !hasK8sIntegration && (
          <>
            {k8sCallout}
            <EuiSpacer size="m" />
          </>
        )}
        {platform === 'kubernetes' && isManaged && !isPlatformUnavailableForFips && (
          <>
            <KubernetesInstructions
              onCopy={onCopy}
              onDownload={onCopy}
              enrollmentAPIKey={enrollToken}
              fleetServerHost={fleetServerHost}
            />
            <EuiSpacer size="s" />
          </>
        )}
        {!hasK8sIntegrationMultiPage && !isPlatformUnavailableForFips && (
          <>
            {platform === 'kubernetes' && (
              <EuiText>
                <EuiSpacer size="s" />
                <FormattedMessage
                  id="xpack.fleet.agentEnrollment.kubernetesCommandInstructions"
                  defaultMessage="From the directory where the manifest is downloaded, run the apply command."
                />
                <EuiSpacer size="m" />
              </EuiText>
            )}

            <EuiCodeBlock
              data-test-subj="enrollmentInstructionsCodeBlock"
              onClick={onTextAreaClick}
              fontSize="m"
              isCopyable={!fullCopyButton}
              paddingSize="m"
              css={css`
                max-width: 1100px;
              `}
              whiteSpace="pre"
            >
              {currentInstallCommand[platform]}
            </EuiCodeBlock>

            <EuiSpacer size="s" />
            {fullCopyButton && (
              <EuiCopy textToCopy={currentInstallCommand[platform]}>
                {(copy) => (
                  <EuiButton
                    color="primary"
                    iconType="copy"
                    size="m"
                    onClick={() => onCopyButtonClick(copy)}
                  >
                    {copyButtonClicked ? (
                      <FormattedMessage
                        id="xpack.fleet.enrollmentInstructions.copyButtonClicked"
                        defaultMessage="Copied"
                      />
                    ) : (
                      <FormattedMessage
                        id="xpack.fleet.enrollmentInstructions.copyButton"
                        defaultMessage="Copy to clipboard"
                      />
                    )}
                  </EuiButton>
                )}
              </EuiCopy>
            )}
          </>
        )}
      </>
    </>
  );
};
