/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CommandsByPlatform } from '../../../applications/fleet/components/fleet_server_instructions/utils/install_command_utils';
import type { DownloadSource, EnrollmentSettingsProxy } from '../../../types';
import { getAgentPackageName, getDownloadBaseUrl, getDownloadSourceProxyArgs } from '../manual';

export const StandaloneInstructions = ({
  agentVersion,
  downloadSource,
  downloadSourceProxy,
  isFips,
}: {
  agentVersion: string;
  downloadSource?: DownloadSource;
  downloadSourceProxy?: EnrollmentSettingsProxy;
  isFips?: boolean;
}): CommandsByPlatform => {
  const packageName = getAgentPackageName(isFips);
  const downloadBaseUrl = getDownloadBaseUrl(downloadSource);
  const { windows: windowsDownloadSourceProxyArgs, curl: curlDownloadSourceProxyArgs } =
    getDownloadSourceProxyArgs(downloadSourceProxy);

  const linuxDebAarch64Command = `curl -L -O ${downloadBaseUrl}/beats/elastic-agent/${packageName}-${agentVersion}-arm64.deb ${curlDownloadSourceProxyArgs}
sudo dpkg -i ${packageName}-${agentVersion}-arm64.deb \nsudo systemctl enable elastic-agent \nsudo systemctl start elastic-agent`;

  const linuxDebX8664Command = `curl -L -O ${downloadBaseUrl}/beats/elastic-agent/${packageName}-${agentVersion}-amd64.deb ${curlDownloadSourceProxyArgs}
sudo dpkg -i ${packageName}-${agentVersion}-amd64.deb \nsudo systemctl enable elastic-agent \nsudo systemctl start elastic-agent`;

  const linuxRpmAarch64Command = `curl -L -O ${downloadBaseUrl}/beats/elastic-agent/${packageName}-${agentVersion}-aarch64.rpm ${curlDownloadSourceProxyArgs}
sudo rpm -vi ${packageName}-${agentVersion}-aarch64.rpm \nsudo systemctl enable elastic-agent \nsudo systemctl start elastic-agent`;

  const linuxRpmX8664Command = `curl -L -O ${downloadBaseUrl}/beats/elastic-agent/${packageName}-${agentVersion}-x86_64.rpm ${curlDownloadSourceProxyArgs}
sudo rpm -vi ${packageName}-${agentVersion}-x86_64.rpm \nsudo systemctl enable elastic-agent \nsudo systemctl start elastic-agent`;

  const linuxAarch64Command = `curl -L -O ${downloadBaseUrl}/beats/elastic-agent/${packageName}-${agentVersion}-linux-arm64.tar.gz ${curlDownloadSourceProxyArgs}
tar xzvf ${packageName}-${agentVersion}-linux-arm64.tar.gz
cd ${packageName}-${agentVersion}-linux-arm64
sudo ./elastic-agent install`;

  const linuxX8664Command = `curl -L -O ${downloadBaseUrl}/beats/elastic-agent/${packageName}-${agentVersion}-linux-x86_64.tar.gz ${curlDownloadSourceProxyArgs}
tar xzvf ${packageName}-${agentVersion}-linux-x86_64.tar.gz
cd ${packageName}-${agentVersion}-linux-x86_64
sudo ./elastic-agent install`;

  const macAarch64Command = `curl -L -O ${downloadBaseUrl}/beats/elastic-agent/${packageName}-${agentVersion}-darwin-aarch64.tar.gz ${curlDownloadSourceProxyArgs}
tar xzvf ${packageName}-${agentVersion}-darwin-aarch64.tar.gz
cd ${packageName}-${agentVersion}-darwin-aarch64
sudo ./elastic-agent install`;

  const macX8664Command = `curl -L -O ${downloadBaseUrl}/beats/elastic-agent/${packageName}-${agentVersion}-darwin-x86_64.tar.gz ${curlDownloadSourceProxyArgs}
tar xzvf ${packageName}-${agentVersion}-darwin-x86_64.tar.gz
cd ${packageName}-${agentVersion}-darwin-x86_64
sudo ./elastic-agent install`;

  const windowsCommand = `$ProgressPreference = 'SilentlyContinue'
Invoke-WebRequest -Uri ${downloadBaseUrl}/beats/elastic-agent/${packageName}-${agentVersion}-windows-x86_64.zip -OutFile ${packageName}-${agentVersion}-windows-x86_64.zip ${windowsDownloadSourceProxyArgs}
Expand-Archive .\\${packageName}-${agentVersion}-windows-x86_64.zip -DestinationPath .
cd ${packageName}-${agentVersion}-windows-x86_64
.\\elastic-agent.exe install`;

  const windowsArm64Command = `$ProgressPreference = 'SilentlyContinue'
Invoke-WebRequest -Uri ${downloadBaseUrl}/beats/elastic-agent/${packageName}-${agentVersion}-windows-arm64.zip -OutFile ${packageName}-${agentVersion}-windows-arm64.zip ${windowsDownloadSourceProxyArgs}
Expand-Archive .\\${packageName}-${agentVersion}-windows-arm64.zip -DestinationPath .
cd ${packageName}-${agentVersion}-windows-arm64
.\\elastic-agent.exe install`;

  const windowsMSICommand = `$ProgressPreference = 'SilentlyContinue'
Invoke-WebRequest -Uri ${downloadBaseUrl}/beats/elastic-agent/${packageName}-${agentVersion}-windows-x86_64.msi -OutFile ${packageName}-${agentVersion}-windows-x86_64.msi ${windowsDownloadSourceProxyArgs}
.\\${packageName}-${agentVersion}-windows-x86_64.msi install`;

  const k8sCommand = 'kubectl apply -f elastic-agent-standalone-kubernetes.yml';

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
  };
};
