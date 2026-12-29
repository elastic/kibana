/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { DEFAULT_DOWNLOAD_SOURCE_URI } from '../../../../common/constants';
import { PLATFORM_WITH_INSTALL_SERVERS, type EXTENDED_PLATFORM_TYPE } from '../../../hooks';
import type { DownloadSource, ProxyConfig, FleetServerHost } from '../../../types';

function getFleetServerHostsEnrollArgs({
  apiKey,
  fleetServerHost,
  fleetServerHostConfig,
  fleetProxy,
  showInstallServers,
  platform,
}: {
  apiKey: string;
  fleetServerHost: string;
  fleetServerHostConfig?: FleetServerHost;
  fleetProxy?: ProxyConfig;
  showInstallServers?: boolean;
  platform: EXTENDED_PLATFORM_TYPE;
}) {
  const proxyHeadersArgs = fleetProxy?.proxy_headers
    ? Object.entries(fleetProxy.proxy_headers).reduce((acc, [proxyKey, proyVal]) => {
        acc += ` --proxy-header "${proxyKey}=${proyVal}"`;

        return acc;
      }, '')
    : '';
  const proxyArgs = fleetProxy ? ` --proxy-url=${fleetProxy.url}${proxyHeadersArgs}` : '';
  const showInstallServersArgs =
    showInstallServers && PLATFORM_WITH_INSTALL_SERVERS.includes(platform)
      ? ' --install-servers'
      : '';
  const agentCAArg = fleetServerHostConfig?.ssl?.agent_certificate_authorities
    ? ` --certificate-authorities=${fleetServerHostConfig.ssl.agent_certificate_authorities.join(
        ','
      )}`
    : '';
  const agentCertArg = fleetServerHostConfig?.ssl?.agent_certificate
    ? ` --elastic-agent-cert=${fleetServerHostConfig.ssl.agent_certificate} --elastic-agent-cert-key=PATH_TO_ELASTIC_AGENT_CERT_KEY`
    : '';
  // IPv6 hosts contain `[`, which zsh treats as a glob pattern, so the URL must be quoted.
  // The MSI args are already wrapped in double quotes, so they must not be quoted again.
  const host = fleetServerHost || `FLEET_SERVER_HOST`;
  const fleetUrl = host.includes('[') && platform !== 'windows_msi' ? `"${host}"` : host;
  return `--url=${fleetUrl} --enrollment-token=${apiKey}${proxyArgs}${showInstallServersArgs}${agentCAArg}${agentCertArg}`;
}

/** Returns the Elastic Agent artifact name prefix, which differs for FIPS-compliant packages. */
export const getAgentPackageName = (isFips?: boolean): string =>
  isFips ? 'elastic-agent-fips' : 'elastic-agent';

export const getDownloadBaseUrl = (downloadSource?: DownloadSource) => {
  const source = downloadSource?.host || DEFAULT_DOWNLOAD_SOURCE_URI;
  return source.endsWith('/') ? source.substring(0, source.length - 1) : source;
};

export const getDownloadSourceProxyArgs = (downloadSourceProxy?: ProxyConfig) => {
  const windows = `${downloadSourceProxy?.url ? `-Proxy "${downloadSourceProxy.url}"` : ''} ${
    downloadSourceProxy?.proxy_headers
      ? `-Headers @{${Object.entries(downloadSourceProxy.proxy_headers)
          .reduce((acc, [proxyKey, proyVal]) => {
            acc.push(`"${proxyKey}"="${proyVal}"`);
            return acc;
          }, [] as string[])
          .join('; ')}}`
      : ''
  }`.trim();
  const curl = `${downloadSourceProxy?.url ? `--proxy ${downloadSourceProxy.url}` : ''} ${
    downloadSourceProxy?.proxy_headers
      ? Object.entries(downloadSourceProxy.proxy_headers)
          .reduce((acc, [proxyKey, proyVal]) => {
            acc.push(`--proxy-header "${proxyKey}=${proyVal}"`);
            return acc;
          }, [] as string[])
          .join(' ')
      : ''
  }`.trim();

  return {
    windows,
    curl,
  };
};

export const ManualInstructions = ({
  apiKey,
  fleetServerHost,
  fleetServerHostConfig,
  fleetProxy,
  downloadSource,
  downloadSourceProxy,
  agentVersion: agentVersion,
  gcpProjectId = '<PROJECT_ID>',
  gcpOrganizationId = '<ORGANIZATION_ID>',
  gcpAccountType,
  showInstallServers,
  isFips,
}: {
  apiKey: string;
  fleetServerHost: string;
  fleetServerHostConfig?: FleetServerHost;
  fleetProxy?: ProxyConfig;
  downloadSource?: DownloadSource;
  downloadSourceProxy?: ProxyConfig;
  agentVersion: string;
  gcpProjectId?: string;
  gcpOrganizationId?: string;
  gcpAccountType?: string;
  showInstallServers?: boolean;
  isFips?: boolean;
}) => {
  const packageName = getAgentPackageName(isFips);
  const getEnrollArgsByPlatForm = (platform: EXTENDED_PLATFORM_TYPE) => {
    return getFleetServerHostsEnrollArgs({
      apiKey,
      fleetServerHost,
      fleetServerHostConfig,
      platform,
      fleetProxy,
      showInstallServers,
    });
  };
  const downloadBaseUrl = getDownloadBaseUrl(downloadSource);

  const k8sCommand = 'kubectl apply -f elastic-agent-managed-kubernetes.yml';

  const { windows: windowsDownloadSourceProxyArgs, curl: curlDownloadSourceProxyArgs } =
    getDownloadSourceProxyArgs(downloadSourceProxy);

  const debOrRpmWithInstallServers = showInstallServers ? `ELASTIC_AGENT_FLAVOR=servers ` : '';

  const linuxAarch64Command = `curl -L -O ${downloadBaseUrl}/beats/elastic-agent/${packageName}-${agentVersion}-linux-arm64.tar.gz ${curlDownloadSourceProxyArgs}
tar xzvf ${packageName}-${agentVersion}-linux-arm64.tar.gz
cd elastic-agent-${agentVersion}-linux-arm64
sudo ./elastic-agent install ${getEnrollArgsByPlatForm('linux_aarch64')}`;

  const linuxX8664Command = `curl -L -O ${downloadBaseUrl}/beats/elastic-agent/${packageName}-${agentVersion}-linux-x86_64.tar.gz ${curlDownloadSourceProxyArgs}
tar xzvf ${packageName}-${agentVersion}-linux-x86_64.tar.gz
cd elastic-agent-${agentVersion}-linux-x86_64
sudo ./elastic-agent install ${getEnrollArgsByPlatForm('linux_x86_64')}`;

  const macAarch64Command = `curl -L -O ${downloadBaseUrl}/beats/elastic-agent/${packageName}-${agentVersion}-darwin-aarch64.tar.gz ${curlDownloadSourceProxyArgs}
tar xzvf ${packageName}-${agentVersion}-darwin-aarch64.tar.gz
cd elastic-agent-${agentVersion}-darwin-aarch64
sudo ./elastic-agent install ${getEnrollArgsByPlatForm('mac_aarch64')}`;

  const macX8664Command = `curl -L -O ${downloadBaseUrl}/beats/elastic-agent/${packageName}-${agentVersion}-darwin-x86_64.tar.gz ${curlDownloadSourceProxyArgs}
tar xzvf ${packageName}-${agentVersion}-darwin-x86_64.tar.gz
cd elastic-agent-${agentVersion}-darwin-x86_64
sudo ./elastic-agent install ${getEnrollArgsByPlatForm('mac_x86_64')}`;

  const windowsCommand = `$ProgressPreference = 'SilentlyContinue'
Invoke-WebRequest -Uri ${downloadBaseUrl}/beats/elastic-agent/${packageName}-${agentVersion}-windows-x86_64.zip -OutFile ${packageName}-${agentVersion}-windows-x86_64.zip ${windowsDownloadSourceProxyArgs}
Expand-Archive .\\${packageName}-${agentVersion}-windows-x86_64.zip -DestinationPath .
cd elastic-agent-${agentVersion}-windows-x86_64
.\\elastic-agent.exe install ${getEnrollArgsByPlatForm('windows')}`;

  const windowsArm64Command = `$ProgressPreference = 'SilentlyContinue'
Invoke-WebRequest -Uri ${downloadBaseUrl}/beats/elastic-agent/${packageName}-${agentVersion}-windows-arm64.zip -OutFile ${packageName}-${agentVersion}-windows-arm64.zip ${windowsDownloadSourceProxyArgs}
Expand-Archive .\\${packageName}-${agentVersion}-windows-arm64.zip -DestinationPath .
cd elastic-agent-${agentVersion}-windows-arm64
.\\elastic-agent.exe install ${getEnrollArgsByPlatForm('windows_arm64')}`;

  const windowsMSICommand = `$ProgressPreference = 'SilentlyContinue'
Invoke-WebRequest -Uri ${downloadBaseUrl}/beats/elastic-agent/${packageName}-${agentVersion}-windows-x86_64.msi -OutFile ${packageName}-${agentVersion}-windows-x86_64.msi ${windowsDownloadSourceProxyArgs}
.\\${packageName}-${agentVersion}-windows-x86_64.msi --% INSTALLARGS="${getEnrollArgsByPlatForm(
    'windows_msi'
  )}"`;

  const linuxDebAarch64Command = `curl -L -O ${downloadBaseUrl}/beats/elastic-agent/${packageName}-${agentVersion}-arm64.deb ${curlDownloadSourceProxyArgs}
sudo ${debOrRpmWithInstallServers}dpkg -i ${packageName}-${agentVersion}-arm64.deb
sudo systemctl enable elastic-agent \nsudo systemctl start elastic-agent \nsudo elastic-agent enroll ${getEnrollArgsByPlatForm(
    'deb_aarch64'
  )} \n`;

  const linuxDebX8664Command = `curl -L -O ${downloadBaseUrl}/beats/elastic-agent/${packageName}-${agentVersion}-amd64.deb ${curlDownloadSourceProxyArgs}
sudo ${debOrRpmWithInstallServers}dpkg -i ${packageName}-${agentVersion}-amd64.deb
sudo systemctl enable elastic-agent \nsudo systemctl start elastic-agent \nsudo elastic-agent enroll ${getEnrollArgsByPlatForm(
    'deb_x86_64'
  )} \n`;

  const linuxRpmAarch64Command = `curl -L -O ${downloadBaseUrl}/beats/elastic-agent/${packageName}-${agentVersion}-aarch64.rpm ${curlDownloadSourceProxyArgs}
sudo ${debOrRpmWithInstallServers}rpm -vi ${packageName}-${agentVersion}-aarch64.rpm
sudo systemctl enable elastic-agent \nsudo systemctl start elastic-agent \nsudo elastic-agent enroll ${getEnrollArgsByPlatForm(
    'rpm_aarch64'
  )} \n`;

  const linuxRpmX8664Command = `curl -L -O ${downloadBaseUrl}/beats/elastic-agent/${packageName}-${agentVersion}-x86_64.rpm ${curlDownloadSourceProxyArgs}
sudo ${debOrRpmWithInstallServers}rpm -vi ${packageName}-${agentVersion}-x86_64.rpm
sudo systemctl enable elastic-agent \nsudo systemctl start elastic-agent \nsudo elastic-agent enroll ${getEnrollArgsByPlatForm(
    'rpm_x86_64'
  )} \n`;

  // google shell commands
  const googleShellEnrollArgs = getEnrollArgsByPlatForm('google_shell');

  const googleShellFleetServerUrl = googleShellEnrollArgs
    ?.split('--url=')
    ?.pop()
    ?.split('--enrollment')[0];
  const googleShellEnrollmentToken = googleShellEnrollArgs?.split('--enrollment-token=')[1];

  const googleCloudShellCommand = `gcloud config set project ${gcpProjectId} && ${
    gcpAccountType === 'organization-account' ? `ORG_ID=${gcpOrganizationId}` : ``
  } FLEET_URL=${googleShellFleetServerUrl?.trim()} ENROLLMENT_TOKEN=${googleShellEnrollmentToken} STACK_VERSION=${agentVersion} ./deploy.sh`;

  return {
    linux_aarch64: linuxAarch64Command,
    linux_x86_64: linuxX8664Command,
    mac_aarch64: macAarch64Command,
    mac_x86_64: macX8664Command,
    windows: windowsCommand,
    windows_arm64: windowsArm64Command,
    windows_msi: windowsMSICommand,
    deb_aarch64: linuxDebAarch64Command,
    deb_x86_64: linuxDebX8664Command,
    rpm_aarch64: linuxRpmAarch64Command,
    rpm_x86_64: linuxRpmX8664Command,
    kubernetes: k8sCommand,
    cloudFormation: '',
    googleCloudShell: googleCloudShellCommand,
  };
};
