/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DownloadSource, ProxyConfig, FleetServerHost } from '../../../../../../common/types';
import {
  getAgentPackageName,
  getDownloadBaseUrl,
  getDownloadSourceProxyArgs,
} from '../../../../../components/enrollment_instructions/manual';
import type { PLATFORM_TYPE } from '../../../hooks';
import { PLATFORM_WITH_INSTALL_SERVERS } from '../../../hooks';

export type CommandsByPlatform = {
  [key in PLATFORM_TYPE]: string;
};

function getArtifact(
  platform: PLATFORM_TYPE,
  kibanaVersion: string,
  downloadSource?: DownloadSource,
  downloadSourceProxy?: ProxyConfig,
  packageName: string = getAgentPackageName()
) {
  const ARTIFACT_BASE_URL = `${getDownloadBaseUrl(downloadSource)}/beats/elastic-agent`;
  const { windows: windowsDownloadSourceProxyArgs, curl: curlDownloadSourceProxyArgs } =
    getDownloadSourceProxyArgs(downloadSourceProxy);

  const appendWindowsDownloadSourceProxyArgs = windowsDownloadSourceProxyArgs
    ? ` ${windowsDownloadSourceProxyArgs}`
    : '';
  const appendCurlDownloadSourceProxyArgs = curlDownloadSourceProxyArgs
    ? ` ${curlDownloadSourceProxyArgs}`
    : '';

  const artifactMap: Record<PLATFORM_TYPE, { downloadCommand: string }> = {
    linux_aarch64: {
      downloadCommand: [
        `curl -L -O ${ARTIFACT_BASE_URL}/${packageName}-${kibanaVersion}-linux-arm64.tar.gz${appendCurlDownloadSourceProxyArgs}`,
        `tar xzvf ${packageName}-${kibanaVersion}-linux-arm64.tar.gz`,
        `cd elastic-agent-${kibanaVersion}-linux-arm64`,
      ].join(`\n`),
    },
    linux_x86_64: {
      downloadCommand: [
        `curl -L -O ${ARTIFACT_BASE_URL}/${packageName}-${kibanaVersion}-linux-x86_64.tar.gz${appendCurlDownloadSourceProxyArgs}`,
        `tar xzvf ${packageName}-${kibanaVersion}-linux-x86_64.tar.gz`,
        `cd elastic-agent-${kibanaVersion}-linux-x86_64`,
      ].join(`\n`),
    },
    mac_aarch64: {
      downloadCommand: [
        `curl -L -O ${ARTIFACT_BASE_URL}/${packageName}-${kibanaVersion}-darwin-aarch64.tar.gz${appendCurlDownloadSourceProxyArgs}`,
        `tar xzvf ${packageName}-${kibanaVersion}-darwin-aarch64.tar.gz`,
        `cd elastic-agent-${kibanaVersion}-darwin-aarch64`,
      ].join(`\n`),
    },
    mac_x86_64: {
      downloadCommand: [
        `curl -L -O ${ARTIFACT_BASE_URL}/${packageName}-${kibanaVersion}-darwin-x86_64.tar.gz${appendCurlDownloadSourceProxyArgs}`,
        `tar xzvf ${packageName}-${kibanaVersion}-darwin-x86_64.tar.gz`,
        `cd elastic-agent-${kibanaVersion}-darwin-x86_64`,
      ].join(`\n`),
    },
    windows: {
      downloadCommand: [
        `$ProgressPreference = 'SilentlyContinue'`,
        `Invoke-WebRequest -Uri ${ARTIFACT_BASE_URL}/${packageName}-${kibanaVersion}-windows-x86_64.zip -OutFile ${packageName}-${kibanaVersion}-windows-x86_64.zip${appendWindowsDownloadSourceProxyArgs}`,
        `Expand-Archive .\\${packageName}-${kibanaVersion}-windows-x86_64.zip -DestinationPath .`,
        `cd elastic-agent-${kibanaVersion}-windows-x86_64`,
      ].join(`\n`),
    },
    windows_arm64: {
      downloadCommand: [
        `$ProgressPreference = 'SilentlyContinue'`,
        `Invoke-WebRequest -Uri ${ARTIFACT_BASE_URL}/${packageName}-${kibanaVersion}-windows-arm64.zip -OutFile ${packageName}-${kibanaVersion}-windows-arm64.zip${appendWindowsDownloadSourceProxyArgs}`,
        `Expand-Archive .\\${packageName}-${kibanaVersion}-windows-arm64.zip -DestinationPath .`,
        `cd elastic-agent-${kibanaVersion}-windows-arm64`,
      ].join(`\n`),
    },
    windows_msi: {
      downloadCommand: [
        `$ProgressPreference = 'SilentlyContinue'`,
        `Invoke-WebRequest -Uri ${ARTIFACT_BASE_URL}/${packageName}-${kibanaVersion}-windows-x86_64.msi -OutFile ${packageName}-${kibanaVersion}-windows-x86_64.msi${appendWindowsDownloadSourceProxyArgs}`,
      ].join(`\n`),
    },
    deb_aarch64: {
      downloadCommand: [
        `curl -L -O ${ARTIFACT_BASE_URL}/${packageName}-${kibanaVersion}-arm64.deb${appendCurlDownloadSourceProxyArgs}`,
        `sudo ELASTIC_AGENT_FLAVOR=servers dpkg -i ${packageName}-${kibanaVersion}-arm64.deb`,
      ].join(`\n`),
    },
    deb_x86_64: {
      downloadCommand: [
        `curl -L -O ${ARTIFACT_BASE_URL}/${packageName}-${kibanaVersion}-amd64.deb${appendCurlDownloadSourceProxyArgs}`,
        `sudo ELASTIC_AGENT_FLAVOR=servers dpkg -i ${packageName}-${kibanaVersion}-amd64.deb`,
      ].join(`\n`),
    },
    rpm_aarch64: {
      downloadCommand: [
        `curl -L -O ${ARTIFACT_BASE_URL}/${packageName}-${kibanaVersion}-aarch64.rpm${appendCurlDownloadSourceProxyArgs}`,
        `sudo ELASTIC_AGENT_FLAVOR=servers rpm -vi ${packageName}-${kibanaVersion}-aarch64.rpm`,
      ].join(`\n`),
    },
    rpm_x86_64: {
      downloadCommand: [
        `curl -L -O ${ARTIFACT_BASE_URL}/${packageName}-${kibanaVersion}-x86_64.rpm${appendCurlDownloadSourceProxyArgs}`,
        `sudo ELASTIC_AGENT_FLAVOR=servers rpm -vi ${packageName}-${kibanaVersion}-x86_64.rpm`,
      ].join(`\n`),
    },
    kubernetes: {
      downloadCommand: '',
    },
  };

  return artifactMap[platform];
}

export function getInstallCommandForPlatform({
  platform,
  esOutputHost,
  serviceToken,
  esOutputProxy,
  policyId,
  fleetServerHost,
  isProductionDeployment,
  sslCATrustedFingerprint,
  kibanaVersion,
  downloadSource,
  downloadSourceProxy,
  isFips,
}: {
  platform: PLATFORM_TYPE;
  esOutputHost: string;
  serviceToken: string;
  esOutputProxy?: ProxyConfig | undefined;
  policyId?: string;
  fleetServerHost?: FleetServerHost | null;
  isProductionDeployment?: boolean;
  sslCATrustedFingerprint?: string;
  kibanaVersion?: string;
  downloadSource?: DownloadSource;
  downloadSourceProxy?: ProxyConfig;
  isFips?: boolean;
}): string {
  const packageName = getAgentPackageName(isFips);
  const newLineSeparator =
    platform === 'windows' || platform === 'windows_arm64' || platform === 'windows_msi'
      ? '`\n'
      : '\\\n';

  const artifact = getArtifact(
    platform,
    kibanaVersion ?? '',
    downloadSource,
    downloadSourceProxy,
    packageName
  );

  const commandArguments = [];

  if (isProductionDeployment && fleetServerHost) {
    commandArguments.push(['url', fleetServerHost?.host_urls[0]]);
  }

  commandArguments.push(['fleet-server-es', esOutputHost]);
  commandArguments.push(['fleet-server-service-token', serviceToken]);
  if (policyId) {
    commandArguments.push(['fleet-server-policy', policyId]);
  }

  if (sslCATrustedFingerprint) {
    commandArguments.push(['fleet-server-es-ca-trusted-fingerprint', sslCATrustedFingerprint]);
  }

  if (isProductionDeployment) {
    const certificateAuthorities = fleetServerHost?.ssl?.certificate_authorities
      ? `'${fleetServerHost?.ssl?.certificate_authorities}'`
      : '<PATH_TO_CA>';
    const fleetServerCert = fleetServerHost?.ssl?.certificate
      ? `'${fleetServerHost?.ssl?.certificate}'`
      : '<PATH_TO_FLEET_SERVER_CERT>';

    commandArguments.push(['certificate-authorities', certificateAuthorities]);

    if (!sslCATrustedFingerprint) {
      const esCert = fleetServerHost?.ssl?.es_certificate
        ? `'${fleetServerHost?.ssl?.es_certificate}'`
        : '<PATH_TO_ES_CERT>';
      commandArguments.push(['fleet-server-es-ca', esCert]);
    }
    commandArguments.push(['fleet-server-cert', fleetServerCert]);
    commandArguments.push(['fleet-server-cert-key', '<PATH_TO_FLEET_SERVER_CERT_KEY>']);
  }

  commandArguments.push(['fleet-server-port', '8220']);

  if (PLATFORM_WITH_INSTALL_SERVERS.includes(platform)) {
    commandArguments.push(['install-servers']);
  }

  const enrollmentProxyArgs = [];
  if (esOutputProxy) {
    enrollmentProxyArgs.push(['proxy-url', esOutputProxy.url]);
    Object.entries(esOutputProxy.proxy_headers || []).forEach(([key, value]) => {
      enrollmentProxyArgs.push(['proxy-header', `"${key}=${value}"`]);
    });
  }

  const commandArgumentsStr = [...commandArguments, ...enrollmentProxyArgs]
    .reduce((acc, [key, val]) => {
      if (acc === '' && key === 'url') {
        return `--${key}=${val}`;
      }
      const valOrEmpty = val ? `=${val}` : '';
      return (acc += ` ${newLineSeparator}  --${key}${valOrEmpty}`);
    }, '')
    .trim();

  const commands = {
    linux_aarch64: `${artifact.downloadCommand}\nsudo ./elastic-agent install ${commandArgumentsStr}`,
    linux_x86_64: `${artifact.downloadCommand}\nsudo ./elastic-agent install ${commandArgumentsStr}`,
    mac_aarch64: `${artifact.downloadCommand}\nsudo ./elastic-agent install ${commandArgumentsStr}`,
    mac_x86_64: `${artifact.downloadCommand}\nsudo ./elastic-agent install ${commandArgumentsStr}`,
    windows: `${artifact.downloadCommand}\n.\\elastic-agent.exe install ${commandArgumentsStr}`,
    windows_arm64: `${artifact.downloadCommand}\n.\\elastic-agent.exe install ${commandArgumentsStr}`,
    windows_msi: `${artifact.downloadCommand}\n.\\${packageName}-${kibanaVersion}-windows-x86_64.msi --% INSTALLARGS="${commandArgumentsStr}"`,
    deb_aarch64: `${artifact.downloadCommand}\nsudo systemctl enable elastic-agent\nsudo systemctl start elastic-agent\nsudo elastic-agent enroll ${commandArgumentsStr}`,
    deb_x86_64: `${artifact.downloadCommand}\nsudo systemctl enable elastic-agent\nsudo systemctl start elastic-agent\nsudo elastic-agent enroll ${commandArgumentsStr}`,
    rpm_aarch64: `${artifact.downloadCommand}\nsudo systemctl enable elastic-agent\nsudo systemctl start elastic-agent\nsudo elastic-agent enroll ${commandArgumentsStr}`,
    rpm_x86_64: `${artifact.downloadCommand}\nsudo systemctl enable elastic-agent\nsudo systemctl start elastic-agent\nsudo elastic-agent enroll ${commandArgumentsStr}`,
    kubernetes: '',
    cloudFormation: '',
    googleCloudShell: '',
  };

  return commands[platform];
}
