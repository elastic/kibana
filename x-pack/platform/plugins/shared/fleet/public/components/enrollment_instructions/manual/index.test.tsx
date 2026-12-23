/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ManualInstructions } from '.';

describe('ManualInstructions', () => {
  describe('With an IPv6 Fleet Server URL', () => {
    const result = ManualInstructions({
      apiKey: 'APIKEY',
      fleetServerHost: 'https://[::1]:8220',
      agentVersion: '9.0.0',
    });
    const quotedArgs = '--url="https://[::1]:8220" --enrollment-token=APIKEY';

    it.each([
      'linux_aarch64',
      'linux_x86_64',
      'deb_aarch64',
      'deb_x86_64',
      'rpm_aarch64',
      'rpm_x86_64',
      'mac_aarch64',
      'mac_x86_64',
      'windows',
      'windows_arm64',
    ] as const)('should quote the URL for %s', (platform) => {
      expect(result[platform]).toContain(quotedArgs);
    });

    it('should not nest quotes inside the windows msi INSTALLARGS quotes', () => {
      expect(result.windows_msi).toContain(
        'INSTALLARGS="--url=https://[::1]:8220 --enrollment-token=APIKEY"'
      );
    });

    it('should quote the URL for google cloud shell', () => {
      expect(result.googleCloudShell).toContain('FLEET_URL="https://[::1]:8220" ENROLLMENT_TOKEN=');
    });
  });

  describe('With basic parameters', () => {
    const result = ManualInstructions({
      apiKey: 'APIKEY',
      fleetServerHost: 'https://testhost',
      agentVersion: '9.0.0',
    });

    it('should return instructions for linux_aarch64', async () => {
      expect(result.linux_aarch64.split('\n')).toEqual([
        'curl -L -O https://artifacts.elastic.co/downloads/beats/elastic-agent/elastic-agent-9.0.0-linux-arm64.tar.gz ',
        'tar xzvf elastic-agent-9.0.0-linux-arm64.tar.gz',
        'cd elastic-agent-9.0.0-linux-arm64',
        'sudo ./elastic-agent install --url=https://testhost --enrollment-token=APIKEY',
      ]);
    });

    it('should return instructions for linux_x86_64', async () => {
      expect(result.linux_x86_64.split('\n')).toEqual([
        'curl -L -O https://artifacts.elastic.co/downloads/beats/elastic-agent/elastic-agent-9.0.0-linux-x86_64.tar.gz ',
        'tar xzvf elastic-agent-9.0.0-linux-x86_64.tar.gz',
        'cd elastic-agent-9.0.0-linux-x86_64',
        'sudo ./elastic-agent install --url=https://testhost --enrollment-token=APIKEY',
      ]);
    });

    it('should return instructions for deb_aarch64', async () => {
      expect(result.deb_aarch64.split('\n')).toEqual([
        'curl -L -O https://artifacts.elastic.co/downloads/beats/elastic-agent/elastic-agent-9.0.0-arm64.deb ',
        'sudo dpkg -i elastic-agent-9.0.0-arm64.deb',
        'sudo systemctl enable elastic-agent ',
        'sudo systemctl start elastic-agent ',
        'sudo elastic-agent enroll --url=https://testhost --enrollment-token=APIKEY ',
        '',
      ]);
    });

    it('should return instructions for deb_x86_64', async () => {
      expect(result.deb_x86_64.split('\n')).toEqual([
        'curl -L -O https://artifacts.elastic.co/downloads/beats/elastic-agent/elastic-agent-9.0.0-amd64.deb ',
        'sudo dpkg -i elastic-agent-9.0.0-amd64.deb',
        'sudo systemctl enable elastic-agent ',
        'sudo systemctl start elastic-agent ',
        'sudo elastic-agent enroll --url=https://testhost --enrollment-token=APIKEY ',
        '',
      ]);
    });

    it('should return instructions for rpm_aarch64', async () => {
      expect(result.rpm_aarch64.split('\n')).toEqual([
        'curl -L -O https://artifacts.elastic.co/downloads/beats/elastic-agent/elastic-agent-9.0.0-aarch64.rpm ',
        'sudo rpm -vi elastic-agent-9.0.0-aarch64.rpm',
        'sudo systemctl enable elastic-agent ',
        'sudo systemctl start elastic-agent ',
        'sudo elastic-agent enroll --url=https://testhost --enrollment-token=APIKEY ',
        '',
      ]);
    });

    it('should return instructions for rpm_x86_64', async () => {
      expect(result.rpm_x86_64.split('\n')).toEqual([
        'curl -L -O https://artifacts.elastic.co/downloads/beats/elastic-agent/elastic-agent-9.0.0-x86_64.rpm ',
        'sudo rpm -vi elastic-agent-9.0.0-x86_64.rpm',
        'sudo systemctl enable elastic-agent ',
        'sudo systemctl start elastic-agent ',
        'sudo elastic-agent enroll --url=https://testhost --enrollment-token=APIKEY ',
        '',
      ]);
    });

    it('should return instructions for mac_aarch64', async () => {
      expect(result.mac_aarch64.split('\n')).toEqual([
        'curl -L -O https://artifacts.elastic.co/downloads/beats/elastic-agent/elastic-agent-9.0.0-darwin-aarch64.tar.gz ',
        'tar xzvf elastic-agent-9.0.0-darwin-aarch64.tar.gz',
        'cd elastic-agent-9.0.0-darwin-aarch64',
        'sudo ./elastic-agent install --url=https://testhost --enrollment-token=APIKEY',
      ]);
    });

    it('should return instructions for mac_x86_64', async () => {
      expect(result.mac_x86_64.split('\n')).toEqual([
        'curl -L -O https://artifacts.elastic.co/downloads/beats/elastic-agent/elastic-agent-9.0.0-darwin-x86_64.tar.gz ',
        'tar xzvf elastic-agent-9.0.0-darwin-x86_64.tar.gz',
        'cd elastic-agent-9.0.0-darwin-x86_64',
        'sudo ./elastic-agent install --url=https://testhost --enrollment-token=APIKEY',
      ]);
    });

    it('should return instructions for windows', async () => {
      expect(result.windows.split('\n')).toEqual([
        "$ProgressPreference = 'SilentlyContinue'",
        'Invoke-WebRequest -Uri https://artifacts.elastic.co/downloads/beats/elastic-agent/elastic-agent-9.0.0-windows-x86_64.zip -OutFile elastic-agent-9.0.0-windows-x86_64.zip ',
        'Expand-Archive .\\elastic-agent-9.0.0-windows-x86_64.zip -DestinationPath .',
        'cd elastic-agent-9.0.0-windows-x86_64',
        '.\\elastic-agent.exe install --url=https://testhost --enrollment-token=APIKEY',
      ]);
    });

    it('should return instructions for windows msi', async () => {
      expect(result.windows_msi.split('\n')).toEqual([
        "$ProgressPreference = 'SilentlyContinue'",
        'Invoke-WebRequest -Uri https://artifacts.elastic.co/downloads/beats/elastic-agent/elastic-agent-9.0.0-windows-x86_64.msi -OutFile elastic-agent-9.0.0-windows-x86_64.msi ',
        '.\\elastic-agent-9.0.0-windows-x86_64.msi --% INSTALLARGS="--url=https://testhost --enrollment-token=APIKEY"',
      ]);
    });

    it('should return instructions for kubernetes', async () => {
      expect(result.kubernetes.split('\n')).toEqual([
        'kubectl apply -f elastic-agent-managed-kubernetes.yml',
      ]);
    });
  });

  describe('With showInstallServers', () => {
    const result = ManualInstructions({
      apiKey: 'APIKEY',
      fleetServerHost: 'https://testhost',
      agentVersion: '9.0.0',
      showInstallServers: true,
    });

    it('should return instructions for linux_aarch64', async () => {
      expect(result.linux_aarch64.split('\n')).toEqual([
        'curl -L -O https://artifacts.elastic.co/downloads/beats/elastic-agent/elastic-agent-9.0.0-linux-arm64.tar.gz ',
        'tar xzvf elastic-agent-9.0.0-linux-arm64.tar.gz',
        'cd elastic-agent-9.0.0-linux-arm64',
        'sudo ./elastic-agent install --url=https://testhost --enrollment-token=APIKEY --install-servers',
      ]);
    });

    it('should return instructions for linux_x86_64', async () => {
      expect(result.linux_x86_64.split('\n')).toEqual([
        'curl -L -O https://artifacts.elastic.co/downloads/beats/elastic-agent/elastic-agent-9.0.0-linux-x86_64.tar.gz ',
        'tar xzvf elastic-agent-9.0.0-linux-x86_64.tar.gz',
        'cd elastic-agent-9.0.0-linux-x86_64',
        'sudo ./elastic-agent install --url=https://testhost --enrollment-token=APIKEY --install-servers',
      ]);
    });

    it('should return instructions for deb_aarch64', async () => {
      expect(result.deb_aarch64.split('\n')).toEqual([
        'curl -L -O https://artifacts.elastic.co/downloads/beats/elastic-agent/elastic-agent-9.0.0-arm64.deb ',
        'sudo ELASTIC_AGENT_FLAVOR=servers dpkg -i elastic-agent-9.0.0-arm64.deb',
        'sudo systemctl enable elastic-agent ',
        'sudo systemctl start elastic-agent ',
        'sudo elastic-agent enroll --url=https://testhost --enrollment-token=APIKEY ',
        '',
      ]);
    });

    it('should return instructions for deb_x86_64', async () => {
      expect(result.deb_x86_64.split('\n')).toEqual([
        'curl -L -O https://artifacts.elastic.co/downloads/beats/elastic-agent/elastic-agent-9.0.0-amd64.deb ',
        'sudo ELASTIC_AGENT_FLAVOR=servers dpkg -i elastic-agent-9.0.0-amd64.deb',
        'sudo systemctl enable elastic-agent ',
        'sudo systemctl start elastic-agent ',
        'sudo elastic-agent enroll --url=https://testhost --enrollment-token=APIKEY ',
        '',
      ]);
    });

    it('should return instructions for rpm_aarch64', async () => {
      expect(result.rpm_aarch64.split('\n')).toEqual([
        'curl -L -O https://artifacts.elastic.co/downloads/beats/elastic-agent/elastic-agent-9.0.0-aarch64.rpm ',
        'sudo ELASTIC_AGENT_FLAVOR=servers rpm -vi elastic-agent-9.0.0-aarch64.rpm',
        'sudo systemctl enable elastic-agent ',
        'sudo systemctl start elastic-agent ',
        'sudo elastic-agent enroll --url=https://testhost --enrollment-token=APIKEY ',
        '',
      ]);
    });

    it('should return instructions for rpm_x86_64', async () => {
      expect(result.rpm_x86_64.split('\n')).toEqual([
        'curl -L -O https://artifacts.elastic.co/downloads/beats/elastic-agent/elastic-agent-9.0.0-x86_64.rpm ',
        'sudo ELASTIC_AGENT_FLAVOR=servers rpm -vi elastic-agent-9.0.0-x86_64.rpm',
        'sudo systemctl enable elastic-agent ',
        'sudo systemctl start elastic-agent ',
        'sudo elastic-agent enroll --url=https://testhost --enrollment-token=APIKEY ',
        '',
      ]);
    });

    it('should return instructions for mac_aarch64', async () => {
      expect(result.mac_aarch64.split('\n')).toEqual([
        'curl -L -O https://artifacts.elastic.co/downloads/beats/elastic-agent/elastic-agent-9.0.0-darwin-aarch64.tar.gz ',
        'tar xzvf elastic-agent-9.0.0-darwin-aarch64.tar.gz',
        'cd elastic-agent-9.0.0-darwin-aarch64',
        'sudo ./elastic-agent install --url=https://testhost --enrollment-token=APIKEY --install-servers',
      ]);
    });

    it('should return instructions for mac_x86_64', async () => {
      expect(result.mac_x86_64.split('\n')).toEqual([
        'curl -L -O https://artifacts.elastic.co/downloads/beats/elastic-agent/elastic-agent-9.0.0-darwin-x86_64.tar.gz ',
        'tar xzvf elastic-agent-9.0.0-darwin-x86_64.tar.gz',
        'cd elastic-agent-9.0.0-darwin-x86_64',
        'sudo ./elastic-agent install --url=https://testhost --enrollment-token=APIKEY --install-servers',
      ]);
    });

    it('should return instructions for windows', async () => {
      expect(result.windows.split('\n')).toEqual([
        "$ProgressPreference = 'SilentlyContinue'",
        'Invoke-WebRequest -Uri https://artifacts.elastic.co/downloads/beats/elastic-agent/elastic-agent-9.0.0-windows-x86_64.zip -OutFile elastic-agent-9.0.0-windows-x86_64.zip ',
        'Expand-Archive .\\elastic-agent-9.0.0-windows-x86_64.zip -DestinationPath .',
        'cd elastic-agent-9.0.0-windows-x86_64',
        '.\\elastic-agent.exe install --url=https://testhost --enrollment-token=APIKEY --install-servers',
      ]);
    });

    it('should return instructions for windows msi', async () => {
      expect(result.windows_msi.split('\n')).toEqual([
        "$ProgressPreference = 'SilentlyContinue'",
        'Invoke-WebRequest -Uri https://artifacts.elastic.co/downloads/beats/elastic-agent/elastic-agent-9.0.0-windows-x86_64.msi -OutFile elastic-agent-9.0.0-windows-x86_64.msi ',
        '.\\elastic-agent-9.0.0-windows-x86_64.msi --% INSTALLARGS="--url=https://testhost --enrollment-token=APIKEY --install-servers"',
      ]);
    });

    it('should return instructions for kubernetes', async () => {
      expect(result.kubernetes.split('\n')).toEqual([
        'kubectl apply -f elastic-agent-managed-kubernetes.yml',
      ]);
    });

    it('should return instructions for googleCloudShell', async () => {
      expect(result.googleCloudShell.split('\n')).toEqual([
        'gcloud config set project <PROJECT_ID> &&  FLEET_URL=https://testhost ENROLLMENT_TOKEN=APIKEY STACK_VERSION=9.0.0 ./deploy.sh',
      ]);
    });
  });

  describe('With fleetProxy', () => {
    const result = ManualInstructions({
      apiKey: 'APIKEY',
      fleetServerHost: 'https://testhost',
      agentVersion: '9.0.0',
      fleetProxy: {
        url: 'http://test-proxy',
        proxy_headers: { test1: 'header' },
      },
    });

    it('should return instructions for linux_aarch64', async () => {
      expect(result.linux_aarch64.split('\n')).toEqual([
        'curl -L -O https://artifacts.elastic.co/downloads/beats/elastic-agent/elastic-agent-9.0.0-linux-arm64.tar.gz ',
        'tar xzvf elastic-agent-9.0.0-linux-arm64.tar.gz',
        'cd elastic-agent-9.0.0-linux-arm64',
        'sudo ./elastic-agent install --url=https://testhost --enrollment-token=APIKEY --proxy-url=http://test-proxy --proxy-header "test1=header"',
      ]);
    });

    it('should return instructions for linux_x86_64', async () => {
      expect(result.linux_x86_64.split('\n')).toEqual([
        'curl -L -O https://artifacts.elastic.co/downloads/beats/elastic-agent/elastic-agent-9.0.0-linux-x86_64.tar.gz ',
        'tar xzvf elastic-agent-9.0.0-linux-x86_64.tar.gz',
        'cd elastic-agent-9.0.0-linux-x86_64',
        'sudo ./elastic-agent install --url=https://testhost --enrollment-token=APIKEY --proxy-url=http://test-proxy --proxy-header "test1=header"',
      ]);
    });

    it('should return instructions for deb_aarch64', async () => {
      expect(result.deb_aarch64.split('\n')).toEqual([
        'curl -L -O https://artifacts.elastic.co/downloads/beats/elastic-agent/elastic-agent-9.0.0-arm64.deb ',
        'sudo dpkg -i elastic-agent-9.0.0-arm64.deb',
        'sudo systemctl enable elastic-agent ',
        'sudo systemctl start elastic-agent ',
        'sudo elastic-agent enroll --url=https://testhost --enrollment-token=APIKEY --proxy-url=http://test-proxy --proxy-header "test1=header" ',
        '',
      ]);
    });

    it('should return instructions for deb_x86_64', async () => {
      expect(result.deb_x86_64.split('\n')).toEqual([
        'curl -L -O https://artifacts.elastic.co/downloads/beats/elastic-agent/elastic-agent-9.0.0-amd64.deb ',
        'sudo dpkg -i elastic-agent-9.0.0-amd64.deb',
        'sudo systemctl enable elastic-agent ',
        'sudo systemctl start elastic-agent ',
        'sudo elastic-agent enroll --url=https://testhost --enrollment-token=APIKEY --proxy-url=http://test-proxy --proxy-header "test1=header" ',
        '',
      ]);
    });

    it('should return instructions for rpm_aarch64', async () => {
      expect(result.rpm_aarch64.split('\n')).toEqual([
        'curl -L -O https://artifacts.elastic.co/downloads/beats/elastic-agent/elastic-agent-9.0.0-aarch64.rpm ',
        'sudo rpm -vi elastic-agent-9.0.0-aarch64.rpm',
        'sudo systemctl enable elastic-agent ',
        'sudo systemctl start elastic-agent ',
        'sudo elastic-agent enroll --url=https://testhost --enrollment-token=APIKEY --proxy-url=http://test-proxy --proxy-header "test1=header" ',
        '',
      ]);
    });

    it('should return instructions for rpm_x86_64', async () => {
      expect(result.rpm_x86_64.split('\n')).toEqual([
        'curl -L -O https://artifacts.elastic.co/downloads/beats/elastic-agent/elastic-agent-9.0.0-x86_64.rpm ',
        'sudo rpm -vi elastic-agent-9.0.0-x86_64.rpm',
        'sudo systemctl enable elastic-agent ',
        'sudo systemctl start elastic-agent ',
        'sudo elastic-agent enroll --url=https://testhost --enrollment-token=APIKEY --proxy-url=http://test-proxy --proxy-header "test1=header" ',
        '',
      ]);
    });

    it('should return instructions for mac_aarch64', async () => {
      expect(result.mac_aarch64.split('\n')).toEqual([
        'curl -L -O https://artifacts.elastic.co/downloads/beats/elastic-agent/elastic-agent-9.0.0-darwin-aarch64.tar.gz ',
        'tar xzvf elastic-agent-9.0.0-darwin-aarch64.tar.gz',
        'cd elastic-agent-9.0.0-darwin-aarch64',
        'sudo ./elastic-agent install --url=https://testhost --enrollment-token=APIKEY --proxy-url=http://test-proxy --proxy-header "test1=header"',
      ]);
    });

    it('should return instructions for mac_x86_64', async () => {
      expect(result.mac_x86_64.split('\n')).toEqual([
        'curl -L -O https://artifacts.elastic.co/downloads/beats/elastic-agent/elastic-agent-9.0.0-darwin-x86_64.tar.gz ',
        'tar xzvf elastic-agent-9.0.0-darwin-x86_64.tar.gz',
        'cd elastic-agent-9.0.0-darwin-x86_64',
        'sudo ./elastic-agent install --url=https://testhost --enrollment-token=APIKEY --proxy-url=http://test-proxy --proxy-header "test1=header"',
      ]);
    });

    it('should return instructions for windows', async () => {
      expect(result.windows.split('\n')).toEqual([
        "$ProgressPreference = 'SilentlyContinue'",
        'Invoke-WebRequest -Uri https://artifacts.elastic.co/downloads/beats/elastic-agent/elastic-agent-9.0.0-windows-x86_64.zip -OutFile elastic-agent-9.0.0-windows-x86_64.zip ',
        'Expand-Archive .\\elastic-agent-9.0.0-windows-x86_64.zip -DestinationPath .',
        'cd elastic-agent-9.0.0-windows-x86_64',
        '.\\elastic-agent.exe install --url=https://testhost --enrollment-token=APIKEY --proxy-url=http://test-proxy --proxy-header "test1=header"',
      ]);
    });

    it('should return instructions for windows msi', async () => {
      expect(result.windows_msi.split('\n')).toEqual([
        "$ProgressPreference = 'SilentlyContinue'",
        'Invoke-WebRequest -Uri https://artifacts.elastic.co/downloads/beats/elastic-agent/elastic-agent-9.0.0-windows-x86_64.msi -OutFile elastic-agent-9.0.0-windows-x86_64.msi ',
        '.\\elastic-agent-9.0.0-windows-x86_64.msi --% INSTALLARGS="--url=https://testhost --enrollment-token=APIKEY --proxy-url=http://test-proxy --proxy-header "test1=header""',
      ]);
    });

    it('should return instructions for kubernetes', async () => {
      expect(result.kubernetes.split('\n')).toEqual([
        'kubectl apply -f elastic-agent-managed-kubernetes.yml',
      ]);
    });

    it('should return instructions for googleCloudShell', async () => {
      expect(result.googleCloudShell.split('\n')).toEqual([
        'gcloud config set project <PROJECT_ID> &&  FLEET_URL=https://testhost ENROLLMENT_TOKEN=APIKEY --proxy-url=http://test-proxy --proxy-header "test1=header" STACK_VERSION=9.0.0 ./deploy.sh',
      ]);
    });
  });

  describe('With downloadSource and downloadSourceProxy', () => {
    const result = ManualInstructions({
      apiKey: 'APIKEY',
      fleetServerHost: 'https://testhost',
      agentVersion: '9.0.0',
      downloadSource: {
        name: 'ds',
        host: 'http://localregistry.co',
        proxy_id: 'ds_id',
      } as any,
      downloadSourceProxy: {
        id: 'ds_id',
        name: 'ds-proxy',
        url: 'http://ds-proxy',
      } as any,
    });

    it('should return instructions for linux_aarch64', async () => {
      expect(result.linux_aarch64.split('\n')).toEqual([
        'curl -L -O http://localregistry.co/beats/elastic-agent/elastic-agent-9.0.0-linux-arm64.tar.gz --proxy http://ds-proxy',
        'tar xzvf elastic-agent-9.0.0-linux-arm64.tar.gz',
        'cd elastic-agent-9.0.0-linux-arm64',
        'sudo ./elastic-agent install --url=https://testhost --enrollment-token=APIKEY',
      ]);
    });

    it('should return instructions for linux_x86_64', async () => {
      expect(result.linux_x86_64.split('\n')).toEqual([
        'curl -L -O http://localregistry.co/beats/elastic-agent/elastic-agent-9.0.0-linux-x86_64.tar.gz --proxy http://ds-proxy',
        'tar xzvf elastic-agent-9.0.0-linux-x86_64.tar.gz',
        'cd elastic-agent-9.0.0-linux-x86_64',
        'sudo ./elastic-agent install --url=https://testhost --enrollment-token=APIKEY',
      ]);
    });

    it('should return instructions for deb_aarch64', async () => {
      expect(result.deb_aarch64.split('\n')).toEqual([
        'curl -L -O http://localregistry.co/beats/elastic-agent/elastic-agent-9.0.0-arm64.deb --proxy http://ds-proxy',
        'sudo dpkg -i elastic-agent-9.0.0-arm64.deb',
        'sudo systemctl enable elastic-agent ',
        'sudo systemctl start elastic-agent ',
        'sudo elastic-agent enroll --url=https://testhost --enrollment-token=APIKEY ',
        '',
      ]);
    });

    it('should return instructions for deb_x86_64', async () => {
      expect(result.deb_x86_64.split('\n')).toEqual([
        'curl -L -O http://localregistry.co/beats/elastic-agent/elastic-agent-9.0.0-amd64.deb --proxy http://ds-proxy',
        'sudo dpkg -i elastic-agent-9.0.0-amd64.deb',
        'sudo systemctl enable elastic-agent ',
        'sudo systemctl start elastic-agent ',
        'sudo elastic-agent enroll --url=https://testhost --enrollment-token=APIKEY ',
        '',
      ]);
    });

    it('should return instructions for rpm_aarch64', async () => {
      expect(result.rpm_aarch64.split('\n')).toEqual([
        'curl -L -O http://localregistry.co/beats/elastic-agent/elastic-agent-9.0.0-aarch64.rpm --proxy http://ds-proxy',
        'sudo rpm -vi elastic-agent-9.0.0-aarch64.rpm',
        'sudo systemctl enable elastic-agent ',
        'sudo systemctl start elastic-agent ',
        'sudo elastic-agent enroll --url=https://testhost --enrollment-token=APIKEY ',
        '',
      ]);
    });

    it('should return instructions for rpm_x86_64', async () => {
      expect(result.rpm_x86_64.split('\n')).toEqual([
        'curl -L -O http://localregistry.co/beats/elastic-agent/elastic-agent-9.0.0-x86_64.rpm --proxy http://ds-proxy',
        'sudo rpm -vi elastic-agent-9.0.0-x86_64.rpm',
        'sudo systemctl enable elastic-agent ',
        'sudo systemctl start elastic-agent ',
        'sudo elastic-agent enroll --url=https://testhost --enrollment-token=APIKEY ',
        '',
      ]);
    });

    it('should return instructions for mac_aarch64', async () => {
      expect(result.mac_aarch64.split('\n')).toEqual([
        'curl -L -O http://localregistry.co/beats/elastic-agent/elastic-agent-9.0.0-darwin-aarch64.tar.gz --proxy http://ds-proxy',
        'tar xzvf elastic-agent-9.0.0-darwin-aarch64.tar.gz',
        'cd elastic-agent-9.0.0-darwin-aarch64',
        'sudo ./elastic-agent install --url=https://testhost --enrollment-token=APIKEY',
      ]);
    });

    it('should return instructions for mac_x86_64', async () => {
      expect(result.mac_x86_64.split('\n')).toEqual([
        'curl -L -O http://localregistry.co/beats/elastic-agent/elastic-agent-9.0.0-darwin-x86_64.tar.gz --proxy http://ds-proxy',
        'tar xzvf elastic-agent-9.0.0-darwin-x86_64.tar.gz',
        'cd elastic-agent-9.0.0-darwin-x86_64',
        'sudo ./elastic-agent install --url=https://testhost --enrollment-token=APIKEY',
      ]);
    });

    it('should return instructions for windows', async () => {
      expect(result.windows.split('\n')).toEqual([
        "$ProgressPreference = 'SilentlyContinue'",
        'Invoke-WebRequest -Uri http://localregistry.co/beats/elastic-agent/elastic-agent-9.0.0-windows-x86_64.zip -OutFile elastic-agent-9.0.0-windows-x86_64.zip -Proxy "http://ds-proxy"',
        'Expand-Archive .\\elastic-agent-9.0.0-windows-x86_64.zip -DestinationPath .',
        'cd elastic-agent-9.0.0-windows-x86_64',
        '.\\elastic-agent.exe install --url=https://testhost --enrollment-token=APIKEY',
      ]);
    });

    it('should return instructions for windows msi', async () => {
      expect(result.windows_msi.split('\n')).toEqual([
        "$ProgressPreference = 'SilentlyContinue'",
        'Invoke-WebRequest -Uri http://localregistry.co/beats/elastic-agent/elastic-agent-9.0.0-windows-x86_64.msi -OutFile elastic-agent-9.0.0-windows-x86_64.msi -Proxy "http://ds-proxy"',
        '.\\elastic-agent-9.0.0-windows-x86_64.msi --% INSTALLARGS="--url=https://testhost --enrollment-token=APIKEY"',
      ]);
    });

    it('should return instructions for kubernetes', async () => {
      expect(result.kubernetes.split('\n')).toEqual([
        'kubectl apply -f elastic-agent-managed-kubernetes.yml',
      ]);
    });
  });

  describe('For googleCloudShell', () => {
    it('should return instructions with basic commands', async () => {
      const result = ManualInstructions({
        apiKey: 'APIKEY',
        fleetServerHost: 'https://testhost',
        agentVersion: '9.0.0',
      });
      expect(result.googleCloudShell).toEqual(
        'gcloud config set project <PROJECT_ID> &&  FLEET_URL=https://testhost ENROLLMENT_TOKEN=APIKEY STACK_VERSION=9.0.0 ./deploy.sh'
      );
    });

    it('should return correct project_id', async () => {
      const result = ManualInstructions({
        apiKey: 'APIKEY',
        fleetServerHost: 'https://testhost',
        agentVersion: '9.0.0',
        gcpProjectId: 'gcpID',
      });
      expect(result.googleCloudShell).toEqual(
        'gcloud config set project gcpID &&  FLEET_URL=https://testhost ENROLLMENT_TOKEN=APIKEY STACK_VERSION=9.0.0 ./deploy.sh'
      );
    });

    it('should return gcpProjectId when gcpAccountType = organization-account', async () => {
      const result = ManualInstructions({
        apiKey: 'APIKEY',
        fleetServerHost: 'https://testhost',
        agentVersion: '9.0.0',
        gcpAccountType: 'organization-account',
        gcpOrganizationId: 'test-org',
      });
      expect(result.googleCloudShell).toEqual(
        'gcloud config set project <PROJECT_ID> && ORG_ID=test-org FLEET_URL=https://testhost ENROLLMENT_TOKEN=APIKEY STACK_VERSION=9.0.0 ./deploy.sh'
      );
    });

    it('should not return gcpProjectId when gcpAccountType != organization-account', async () => {
      const result = ManualInstructions({
        apiKey: 'APIKEY',
        fleetServerHost: 'https://testhost',
        agentVersion: '9.0.0',
        gcpAccountType: '',
        gcpOrganizationId: 'test-org',
      });
      expect(result.googleCloudShell).toEqual(
        'gcloud config set project <PROJECT_ID> &&  FLEET_URL=https://testhost ENROLLMENT_TOKEN=APIKEY STACK_VERSION=9.0.0 ./deploy.sh'
      );
    });
  });

  describe('With fleetServerHost SSL config', () => {
    const result = ManualInstructions({
      apiKey: 'APIKEY',
      fleetServerHost: 'https://testhost',
      agentVersion: '9.0.0',
      fleetServerHostConfig: {
        id: 'fleet-server',
        name: 'fleet-server',
        is_preconfigured: false,
        is_default: true,
        host_urls: ['https://testhost'],
        ssl: {
          agent_certificate_authorities: ['ca.crt'],
          agent_certificate: 'agent.crt',
        },
      },
    });

    it('should return instructions for linux_aarch64', async () => {
      expect(result.linux_aarch64.split('\n')).toEqual([
        'curl -L -O https://artifacts.elastic.co/downloads/beats/elastic-agent/elastic-agent-9.0.0-linux-arm64.tar.gz ',
        'tar xzvf elastic-agent-9.0.0-linux-arm64.tar.gz',
        'cd elastic-agent-9.0.0-linux-arm64',
        'sudo ./elastic-agent install --url=https://testhost --enrollment-token=APIKEY --certificate-authorities=ca.crt --elastic-agent-cert=agent.crt --elastic-agent-cert-key=PATH_TO_ELASTIC_AGENT_CERT_KEY',
      ]);
    });
  });

  describe('With isFips', () => {
    const result = ManualInstructions({
      apiKey: 'APIKEY',
      fleetServerHost: 'https://testhost',
      agentVersion: '9.0.0',
      isFips: true,
    });

    it('should download the FIPS package for linux_x86_64 and cd into the regular folder', () => {
      expect(result.linux_x86_64.split('\n')).toEqual([
        'curl -L -O https://artifacts.elastic.co/downloads/beats/elastic-agent/elastic-agent-fips-9.0.0-linux-x86_64.tar.gz ',
        'tar xzvf elastic-agent-fips-9.0.0-linux-x86_64.tar.gz',
        'cd elastic-agent-9.0.0-linux-x86_64',
        'sudo ./elastic-agent install --url=https://testhost --enrollment-token=APIKEY',
      ]);
    });

    it('should download the FIPS package for mac_aarch64 and cd into the regular folder', () => {
      expect(result.mac_aarch64.split('\n')).toEqual([
        'curl -L -O https://artifacts.elastic.co/downloads/beats/elastic-agent/elastic-agent-fips-9.0.0-darwin-aarch64.tar.gz ',
        'tar xzvf elastic-agent-fips-9.0.0-darwin-aarch64.tar.gz',
        'cd elastic-agent-9.0.0-darwin-aarch64',
        'sudo ./elastic-agent install --url=https://testhost --enrollment-token=APIKEY',
      ]);
    });

    it('should download the FIPS package for windows_arm64 and cd into the regular folder', () => {
      expect(result.windows_arm64.split('\n')).toEqual([
        "$ProgressPreference = 'SilentlyContinue'",
        'Invoke-WebRequest -Uri https://artifacts.elastic.co/downloads/beats/elastic-agent/elastic-agent-fips-9.0.0-windows-arm64.zip -OutFile elastic-agent-fips-9.0.0-windows-arm64.zip ',
        'Expand-Archive .\\elastic-agent-fips-9.0.0-windows-arm64.zip -DestinationPath .',
        'cd elastic-agent-9.0.0-windows-arm64',
        '.\\elastic-agent.exe install --url=https://testhost --enrollment-token=APIKEY',
      ]);
    });
  });

  describe('With isFips and showInstallServers', () => {
    const result = ManualInstructions({
      apiKey: 'APIKEY',
      fleetServerHost: 'https://testhost',
      agentVersion: '9.0.0',
      showInstallServers: true,
      isFips: true,
    });

    it('should keep --install-servers with the FIPS package for linux_x86_64', () => {
      expect(result.linux_x86_64.split('\n')).toEqual([
        'curl -L -O https://artifacts.elastic.co/downloads/beats/elastic-agent/elastic-agent-fips-9.0.0-linux-x86_64.tar.gz ',
        'tar xzvf elastic-agent-fips-9.0.0-linux-x86_64.tar.gz',
        'cd elastic-agent-9.0.0-linux-x86_64',
        'sudo ./elastic-agent install --url=https://testhost --enrollment-token=APIKEY --install-servers',
      ]);
    });
  });

  describe('With isFips, downloadSource and downloadSourceProxy', () => {
    const result = ManualInstructions({
      apiKey: 'APIKEY',
      fleetServerHost: 'https://testhost',
      agentVersion: '9.0.0',
      downloadSource: {
        name: 'ds',
        host: 'http://localregistry.co',
        proxy_id: 'ds_id',
      } as any,
      downloadSourceProxy: {
        id: 'ds_id',
        name: 'ds-proxy',
        url: 'http://ds-proxy',
      } as any,
      isFips: true,
    });

    it('should download the FIPS package from the custom source for linux_aarch64', () => {
      expect(result.linux_aarch64.split('\n')).toEqual([
        'curl -L -O http://localregistry.co/beats/elastic-agent/elastic-agent-fips-9.0.0-linux-arm64.tar.gz --proxy http://ds-proxy',
        'tar xzvf elastic-agent-fips-9.0.0-linux-arm64.tar.gz',
        'cd elastic-agent-9.0.0-linux-arm64',
        'sudo ./elastic-agent install --url=https://testhost --enrollment-token=APIKEY',
      ]);
    });

    it('should download the FIPS package from the custom source for windows', () => {
      expect(result.windows.split('\n').slice(1, 3)).toEqual([
        'Invoke-WebRequest -Uri http://localregistry.co/beats/elastic-agent/elastic-agent-fips-9.0.0-windows-x86_64.zip -OutFile elastic-agent-fips-9.0.0-windows-x86_64.zip -Proxy "http://ds-proxy"',
        'Expand-Archive .\\elastic-agent-fips-9.0.0-windows-x86_64.zip -DestinationPath .',
      ]);
    });
  });
});
