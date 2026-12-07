/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import React, { lazy, Suspense } from 'react';
import type { ComponentProps } from 'react';
import type { CoreSetup, CoreStart, Plugin, PluginInitializerContext } from '@kbn/core/public';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { Storage } from '@kbn/kibana-utils-browser';
import { RedirectAppLinks } from '@kbn/shared-ux-link-redirect-app';
import type {
  CspClientPluginStartDeps,
  FindingMisconfigurationFlyoutFooterProps,
  FindingsMisconfigurationFlyoutContentProps,
  FindingsMisconfigurationFlyoutHeaderProps,
  FindingsVulnerabilityFlyoutContentProps,
  FindingsVulnerabilityFlyoutFooterProps,
  FindingsVulnerabilityFlyoutHeaderProps,
} from '@kbn/cloud-security-posture';
import { uiMetricService } from '@kbn/cloud-security-posture-common/utils/ui_metrics';
import { NoDataCardKibanaProvider } from '@kbn/shared-ux-card-no-data';
import { CspLoadingState } from './components/csp_loading_state';
import type { CspRouterProps } from './application/csp_router';
import type { CspClientPluginSetup, CspClientPluginStart, CspClientPluginSetupDeps } from './types';
import { CLOUD_SECURITY_POSTURE_PACKAGE_NAME } from '../common/constants';
import { SetupContext } from './application/setup_context';
import {
  type CSPUIConfigType,
  type ExperimentalFeatures,
  parseExperimentalConfigValue,
} from '../common/experimental_features';
import { ExperimentalFeaturesService } from './common/experimental_features_service';

type MisconfigurationFlyoutComponentProps = ComponentProps<
  ReturnType<CspClientPluginStart['getCloudSecurityPostureMisconfigurationFlyout']>['Component']
>;
type VulnerabilityFlyoutComponentProps = ComponentProps<
  ReturnType<CspClientPluginStart['getCloudSecurityPostureVulnerabilityFlyout']>['Component']
>;

const LazyCspPolicyTemplateForm = lazy(
  () => import('./components/fleet_extensions/policy_template_form')
);

const LazyCspCustomAssets = lazy(
  () => import('./components/fleet_extensions/custom_assets_extension')
);

// Misconfiguration Flyout Components
export const LazyCspFindingsMisconfigurationFlyout = lazy(
  () => import('./pages/configurations/findings_flyout/findings_flyout')
);
export const LazyCspFindingsMisconfigurationFlyoutHeader = lazy(
  () => import('./pages/configurations/findings_flyout/findings_right/header')
);
export const LazyCspFindingsMisconfigurationFlyoutBody = lazy(
  () => import('./pages/configurations/findings_flyout/findings_right/content')
);
export const LazyCspFindingsMisconfigurationFlyoutFooter = lazy(
  () => import('./pages/configurations/findings_flyout/findings_right/footer')
);

// Vulnerability Flyout Components
export const LazyCspFindingsVulnerabilityFlyout = lazy(
  () =>
    import('./pages/vulnerabilities/vulnerabilities_finding_flyout/vulnerability_finding_flyout')
);
export const LazyCspFindingsVulnerabilityFlyoutHeader = lazy(
  () =>
    import('./pages/vulnerabilities/vulnerabilities_finding_flyout/vulnerability_finding_right/header')
);
export const LazyCspFindingsVulnerabilityFlyoutBody = lazy(
  () =>
    import('./pages/vulnerabilities/vulnerabilities_finding_flyout/vulnerability_finding_right/content')
);
export const LazyCspFindingsVulnerabilityFlyoutFooter = lazy(
  () =>
    import('./pages/vulnerabilities/vulnerabilities_finding_flyout/vulnerability_finding_right/footer')
);

// Shared "take action" control (create detection rule) without the flyout footer chrome, so
// consumers (e.g. the security solution system flyout) can place it in their own footer layout.
export const LazyCspTakeAction = lazy(() =>
  import('./components/take_action').then((module) => ({ default: module.TakeAction }))
);

const CspRouterLazy = lazy(() => import('./application/csp_router'));
const CspRouter = (props: CspRouterProps) => (
  <Suspense fallback={<CspLoadingState />}>
    <CspRouterLazy {...props} />
  </Suspense>
);

export class CspPlugin implements Plugin<
  CspClientPluginSetup,
  CspClientPluginStart,
  CspClientPluginSetupDeps,
  CspClientPluginStartDeps
> {
  private isCloudEnabled?: boolean;
  private config: CSPUIConfigType;
  private experimentalFeatures: ExperimentalFeatures;

  constructor(private readonly initializerContext: PluginInitializerContext) {
    this.config = this.initializerContext.config.get<CSPUIConfigType>();

    this.experimentalFeatures = parseExperimentalConfigValue(
      this.config.enableExperimental || []
    )?.features;
  }

  public setup(
    _core: CoreSetup<CspClientPluginStartDeps, CspClientPluginStart>,
    plugins: CspClientPluginSetupDeps
  ): CspClientPluginSetup {
    this.isCloudEnabled = plugins.cloud.isCloudEnabled;
    if (plugins.usageCollection) uiMetricService.setup(plugins.usageCollection);

    // Return methods that should be available to other plugins
    return {};
  }

  public start(core: CoreStart, plugins: CspClientPluginStartDeps): CspClientPluginStart {
    ExperimentalFeaturesService.init({ experimentalFeatures: this.experimentalFeatures });
    plugins.fleet.registerExtension({
      package: CLOUD_SECURITY_POSTURE_PACKAGE_NAME,
      view: 'package-policy-replace-define-step',
      Component: LazyCspPolicyTemplateForm,
    });

    plugins.fleet.registerExtension({
      package: CLOUD_SECURITY_POSTURE_PACKAGE_NAME,
      view: 'package-detail-assets',
      Component: LazyCspCustomAssets,
    });

    const storage = new Storage(localStorage);

    // Keep as constant to prevent remounts https://github.com/elastic/kibana/issues/146773
    const App = (props: CspRouterProps) => (
      <KibanaContextProvider services={{ ...core, ...plugins, storage }}>
        <NoDataCardKibanaProvider coreStart={core}>
          <RedirectAppLinks coreStart={core}>
            <div css={{ width: '100%', height: '100%' }}>
              <SetupContext.Provider value={{ isCloudEnabled: this.isCloudEnabled }}>
                <CspRouter {...props} />
              </SetupContext.Provider>
            </div>
          </RedirectAppLinks>
        </NoDataCardKibanaProvider>
      </KibanaContextProvider>
    );

    return {
      getCloudSecurityPostureRouter: () => App,
      getCloudSecurityPostureMisconfigurationFlyout: () => {
        return {
          Component: (props: MisconfigurationFlyoutComponentProps) => (
            <Suspense fallback={<CspLoadingState />}>
              <LazyCspFindingsMisconfigurationFlyout {...props}>
                {props.children}
              </LazyCspFindingsMisconfigurationFlyout>
            </Suspense>
          ),
          Header: (props: FindingsMisconfigurationFlyoutHeaderProps) => (
            <Suspense fallback={<CspLoadingState />}>
              <LazyCspFindingsMisconfigurationFlyoutHeader {...props} />
            </Suspense>
          ),
          Body: (props: FindingsMisconfigurationFlyoutContentProps) => (
            <Suspense fallback={<CspLoadingState />}>
              <LazyCspFindingsMisconfigurationFlyoutBody {...props} />
            </Suspense>
          ),
          Footer: (props: FindingMisconfigurationFlyoutFooterProps) => (
            <Suspense fallback={<CspLoadingState />}>
              <LazyCspFindingsMisconfigurationFlyoutFooter {...props} />
            </Suspense>
          ),
          TakeAction: (props: FindingMisconfigurationFlyoutFooterProps) => (
            <Suspense fallback={<CspLoadingState />}>
              <LazyCspTakeAction {...props} />
            </Suspense>
          ),
        };
      },
      getCloudSecurityPostureVulnerabilityFlyout: () => {
        return {
          Component: (props: VulnerabilityFlyoutComponentProps) => (
            <Suspense fallback={<CspLoadingState />}>
              <LazyCspFindingsVulnerabilityFlyout {...props}>
                {props.children}
              </LazyCspFindingsVulnerabilityFlyout>
            </Suspense>
          ),
          Header: (props: FindingsVulnerabilityFlyoutHeaderProps) => (
            <Suspense fallback={<CspLoadingState />}>
              <LazyCspFindingsVulnerabilityFlyoutHeader {...props} />
            </Suspense>
          ),
          Body: (props: FindingsVulnerabilityFlyoutContentProps) => (
            <Suspense fallback={<CspLoadingState />}>
              <LazyCspFindingsVulnerabilityFlyoutBody {...props} />
            </Suspense>
          ),
          Footer: (props: FindingsVulnerabilityFlyoutFooterProps) => (
            <Suspense fallback={<CspLoadingState />}>
              <LazyCspFindingsVulnerabilityFlyoutFooter {...props} />
            </Suspense>
          ),
          TakeAction: (props: FindingsVulnerabilityFlyoutFooterProps) => (
            <Suspense fallback={<CspLoadingState />}>
              <LazyCspTakeAction {...props} />
            </Suspense>
          ),
        };
      },
    };
  }

  public stop() {}
}
