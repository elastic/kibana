/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { lazy } from 'react';
import type { ConnectorIconProps } from './types';

/**
 * Icon exports for connector specs. Add new icon exports here as they are created.
 * Convention:
 * - key should match the connector.id with the leading dot (e.g., '.virustotal')
 * - value should be a lazy component that imports the icon
 * - chunk name should match the connector.id (e.g., 'connectorIconVirustotal')
 */

export const ConnectorIconsMap: Map<
  string,
  React.LazyExoticComponent<React.ComponentType<ConnectorIconProps>>
> = new Map([
  [
    '.virustotal',
    lazy(() => import(/* webpackChunkName: "connectorIconVirustotal" */ './specs/virustotal/icon')),
  ],
  [
    '.alienvault-otx',
    lazy(
      () =>
        import(/* webpackChunkName: "connectorIconAlienvaultOtx" */ './specs/alienvault_otx/icon')
    ),
  ],
  ['.notion', lazy(() => import(/* webpackChunkName: "connectorNotion" */ './specs/notion/icon'))],
  [
    '.pagerduty_mcp',
    lazy(
      () => import(/* webpackChunkName: "connectorIconPagerdutyMcp" */ './specs/pagerduty/icon')
    ),
  ],
  [
    '.brave-search',
    lazy(
      () => import(/* webpackChunkName: "connectorIconBraveSearch" */ './specs/brave_search/icon')
    ),
  ],
  [
    '.bigquery',
    lazy(() => import(/* webpackChunkName: "connectorIconBigQuery" */ './specs/bigquery/icon')),
  ],
  [
    '.bitdefender_gravityzone',
    lazy(
      () =>
        import(
          /* webpackChunkName: "connectorIconBitdefenderGravityzone" */ './specs/bitdefender_gravityzone/icon'
        )
    ),
  ],
  [
    '.censys',
    lazy(() => import(/* webpackChunkName: "connectorIconCensys" */ './specs/censys/icon')),
  ],
  [
    '.github',
    lazy(() => import(/* webpackChunkName: "connectorIconGithub" */ './specs/github/icon')),
  ],
  [
    '.jina',
    lazy(() => import(/* webpackChunkName: "connectorIconJina" */ './specs/jina/icon/jina')),
  ],
  [
    '.sharepoint-online',
    lazy(
      () =>
        import(
          /* webpackChunkName: "connectorIconsharepointonline" */ './specs/sharepoint_online/icon'
        )
    ),
  ],
  [
    '.salesforce',
    lazy(() => import(/* webpackChunkName: "connectorIconSalesforce" */ './specs/salesforce/icon')),
  ],
  [
    '.abuseipdb',
    lazy(() => import(/* webpackChunkName: "connectorIconAbuseipdb" */ './specs/abuseipdb/icon')),
  ],
  [
    '.active_directory',
    lazy(
      () =>
        import(
          /* webpackChunkName: "connectorIconActiveDirectory" */ './specs/active_directory/icon'
        )
    ),
  ],
  [
    '.greynoise',
    lazy(() => import(/* webpackChunkName: "connectorIconGreynoise" */ './specs/greynoise/icon')),
  ],
  [
    '.shodan',
    lazy(() => import(/* webpackChunkName: "connectorIconShodan" */ './specs/shodan/icon')),
  ],
  [
    '.urlvoid',
    lazy(() => import(/* webpackChunkName: "connectorIconUrlvoid" */ './specs/urlvoid/icon')),
  ],
  [
    '.jira-cloud',
    lazy(
      () =>
        import(/* webpackChunkName: "connectorIconJiraCloud" */ './specs/atlassian/jira-cloud/icon')
    ),
  ],
  [
    '.databricks',
    lazy(() => import(/* webpackChunkName: "connectorIconDatabricks" */ './specs/databricks/icon')),
  ],
  ['.figma', lazy(() => import(/* webpackChunkName: "connectorIconFigma" */ './specs/figma/icon'))],
  [
    '.confluence-cloud',
    lazy(
      () =>
        import(
          /* webpackChunkName: "connectorIconConfluenceCloud" */ './specs/atlassian/confluence_cloud/icon'
        )
    ),
  ],
  [
    '.google_docs',
    lazy(
      () => import(/* webpackChunkName: "connectorIconGoogleDocs" */ './specs/google_docs/icon')
    ),
  ],
  [
    '.google_drive',
    lazy(
      () => import(/* webpackChunkName: "connectorIconGoogleDrive" */ './specs/google_drive/icon')
    ),
  ],
  [
    '.graphql',
    lazy(() => import(/* webpackChunkName: "connectorIconGraphQL" */ './specs/graphql/icon')),
  ],
  [
    '.slack2',
    lazy(() => import(/* webpackChunkName: "connectorIconSlack2" */ './specs/slack/icon')),
  ],

  ['.mysql', lazy(() => import(/* webpackChunkName: "connectorIconMysql" */ './specs/mysql/icon'))],
  ['.gmail', lazy(() => import(/* webpackChunkName: "connectorIconGmail" */ './specs/gmail/icon'))],
  [
    '.azure-blob',
    lazy(() => import(/* webpackChunkName: "connectorIconAzureBlob" */ './specs/azure_blob/icon')),
  ],
  [
    '.firecrawl',
    lazy(() => import(/* webpackChunkName: "connectorIconFirecrawl" */ './specs/firecrawl/icon')),
  ],
  [
    '.forescout_eyesight',
    lazy(
      () =>
        import(
          /* webpackChunkName: "connectorIconforescouteyesight" */ './specs/forescout_eyesight/icon'
        )
    ),
  ],
  ['.zoom', lazy(() => import(/* webpackChunkName: "connectorIconZoom" */ './specs/zoom/icon'))],
  [
    '.zendesk',
    lazy(() => import(/* webpackChunkName: "connectorIconZendesk" */ './specs/zendesk/icon')),
  ],
  [
    '.servicenow_search',
    lazy(
      () =>
        import(
          /* webpackChunkName: "connectorIconservicenowsearch" */ './specs/servicenow_search/icon'
        )
    ),
  ],
  [
    '.1password',
    lazy(
      () => import(/* webpackChunkName: "connectorIconOnePassword" */ './specs/one_password/icon')
    ),
  ],
  [
    '.tavily_mcp',
    lazy(() => import(/* webpackChunkName: "connectorIconTavilyMcp" */ './specs/tavily/icon')),
  ],
  [
    '.google_calendar',
    lazy(
      () =>
        import(/* webpackChunkName: "connectorIconGoogleCalendar" */ './specs/google_calendar/icon')
    ),
  ],
  ['.aws', lazy(() => import(/* webpackChunkName: "connectorIconAws" */ './specs/aws/icon'))],
  [
    '.aws_lambda',
    lazy(() => import(/* webpackChunkName: "connectorIconAwsLambda" */ './specs/aws_lambda/icon')),
  ],
  [
    '.gcp_cloud_functions',
    lazy(
      () =>
        import(
          /* webpackChunkName: "connectorIconGcpCloudFunctions" */ './specs/gcp_cloud_functions/icon'
        )
    ),
  ],
  [
    '.amazon_s3',
    lazy(() => import(/* webpackChunkName: "connectorIconAmazons3" */ './specs/amazon_s3/icon')),
  ],
  [
    '.amazon_dynamodb',
    lazy(
      () =>
        import(/* webpackChunkName: "connectorIconAmazonDynamoDB" */ './specs/amazon_dynamodb/icon')
    ),
  ],
  [
    '.sharepoint-server',
    lazy(
      () =>
        import(
          /* webpackChunkName: "connectorIconsharepointserver" */ './specs/sharepoint_server/icon'
        )
    ),
  ],
  [
    '.hubspot',
    lazy(() => import(/* webpackChunkName: "connectorIconHubspot" */ './specs/hubspot/icon')),
  ],
  [
    '.mattermost',
    lazy(() => import(/* webpackChunkName: "connectorIconMattermost" */ './specs/mattermost/icon')),
  ],
  [
    '.microsoft-teams',
    lazy(
      () =>
        import(/* webpackChunkName: "connectorIconMicrosoftTeams" */ './specs/microsoft_teams/icon')
    ),
  ],
  [
    '.outlook',
    lazy(() => import(/* webpackChunkName: "connectorIconOutlook" */ './specs/outlook/icon')),
  ],
  [
    '.google_cloud_storage',
    lazy(
      () =>
        import(
          /* webpackChunkName: "connectorIconGoogleCloudStorage" */ './specs/google_cloud_storage/icon'
        )
    ),
  ],
  [
    '.snowflake',
    lazy(() => import(/* webpackChunkName: "connectorIconsnowflake" */ './specs/snowflake/icon')),
  ],

  ['.box', lazy(() => import(/* webpackChunkName: "connectorIconbox" */ './specs/box/icon'))],

  [
    '.dropbox',
    lazy(() => import(/* webpackChunkName: "connectorIcondropbox" */ './specs/dropbox/icon')),
  ],
  [
    '.one_drive',
    lazy(() => import(/* webpackChunkName: "connectorIconOneDrive" */ './specs/one_drive/icon')),
  ],
  [
    '.mongodb',
    lazy(() => import(/* webpackChunkName: "connectorIconMongodb" */ './specs/mongodb/icon')),
  ],
  [
    '.ansible_controller',
    lazy(
      () =>
        import(
          /* webpackChunkName: "connectorIconAnsibleController" */ './specs/ansible_controller/icon'
        )
    ),
  ],
  [
    '.argocd',
    lazy(() => import(/* webpackChunkName: "connectorIconArgocd" */ './specs/argocd/icon')),
  ],
  [
    '.monday_com',
    lazy(() => import(/* webpackChunkName: "connectorIconMondayCom" */ './specs/monday_com/icon')),
  ],
  [
    '.sublime_security',
    lazy(
      () =>
        import(
          /* webpackChunkName: "connectorIconSublimeSecurity" */ './specs/sublime_security/icon'
        )
    ),
  ],

  [
    '.trello',
    lazy(() => import(/* webpackChunkName: "connectorIcontrello" */ './specs/trello/icon')),
  ],
  [
    '.workday',
    lazy(() => import(/* webpackChunkName: "connectorIconWorkday" */ './specs/workday/icon')),
  ],
  [
    '.kubernetes',
    lazy(() => import(/* webpackChunkName: "connectorIconKubernetes" */ './specs/kubernetes/icon')),
  ],
  [
    '.posthog',
    lazy(() => import(/* webpackChunkName: "connectorIconposthog" */ './specs/posthog/icon')),
  ],
  [
    '.new_relic',
    lazy(() => import(/* webpackChunkName: "connectorIconNewRelic" */ './specs/new_relic/icon')),
  ],
  [
    '.grafana',
    lazy(() => import(/* webpackChunkName: "connectorIconGrafana" */ './specs/grafana/icon')),
  ],
  [
    '.rootly',
    lazy(() => import(/* webpackChunkName: "connectorIconRootly" */ './specs/rootly/icon')),
  ],
  [
    '.sentry',
    lazy(() => import(/* webpackChunkName: "connectorIconSentry" */ './specs/sentry/icon')),
  ],
  [
    '.buildkite',
    lazy(() => import(/* webpackChunkName: "connectorIconBuildkite" */ './specs/buildkite/icon')),
  ],
  [
    '.dynatrace',
    lazy(() => import(/* webpackChunkName: "connectorIconDynatrace" */ './specs/dynatrace/icon')),
  ],
  [
    '.datadog',
    lazy(() => import(/* webpackChunkName: "connectorIconDatadog" */ './specs/datadog/icon')),
  ],
  [
    '.jenkins',
    lazy(() => import(/* webpackChunkName: "connectorIconjenkins" */ './specs/jenkins/icon')),
  ],
  [
    '.azure_monitor',
    lazy(
      () => import(/* webpackChunkName: "connectorIconazuremonitor" */ './specs/azure_monitor/icon')
    ),
  ],
  [
    '.aws_cloudwatch',
    lazy(
      () =>
        import(/* webpackChunkName: "connectorIconawscloudwatch" */ './specs/aws_cloudwatch/icon')
    ),
  ],
  [
    '.aws_x_ray',
    lazy(() => import(/* webpackChunkName: "connectorIconawsxray" */ './specs/aws_x_ray/icon')),
  ],
  [
    '.aws_ssm',
    lazy(() => import(/* webpackChunkName: "connectorIconAwsSsm" */ './specs/aws_ssm/icon')),
  ],
  [
    '.prometheus',
    lazy(() => import(/* webpackChunkName: "connectorIconPrometheus" */ './specs/prometheus/icon')),
  ],

  [
    '.google_cloud_monitoring',
    lazy(
      () =>
        import(
          /* webpackChunkName: "connectorIcongooglecloudmonitoring" */ './specs/google_cloud_monitoring/icon'
        )
    ),
  ],

  [
    '.opensearch_aws_opensearch_service',
    lazy(
      () =>
        import(
          /* webpackChunkName: "connectorIconopensearchawsopensearchservice" */ './specs/opensearch_aws_opensearch_service/icon'
        )
    ),
  ],
  [
    '.zabbix',
    lazy(() => import(/* webpackChunkName: "connectorIconZabbix" */ './specs/zabbix/icon')),
  ],
  ['.okta', lazy(() => import(/* webpackChunkName: "connectorIconOkta" */ './specs/okta/icon'))],
  [
    '.gcp_iam',
    lazy(() => import(/* webpackChunkName: "connectorIconGcpIam" */ './specs/gcp_iam/icon')),
  ],
  [
    '.gcp_secret_manager',
    lazy(
      () =>
        import(
          /* webpackChunkName: "connectorIconGcpSecretManager" */ './specs/gcp_secret_manager/icon'
        )
    ),
  ],
  ['.unifi', lazy(() => import(/* webpackChunkName: "connectorIconUnifi" */ './specs/unifi/icon'))],
  [
    '.urlscan_io',
    lazy(() => import(/* webpackChunkName: "connectorIconUrlscanIo" */ './specs/urlscan_io/icon')),
  ],

  [
    '.aws_eks',
    lazy(() => import(/* webpackChunkName: "connectorIconAwsEks" */ './specs/aws_eks/icon')),
  ],
  [
    '.google_gke',
    lazy(() => import(/* webpackChunkName: "connectorIconGoogleGke" */ './specs/google_gke/icon')),
  ],
  [
    '.bitbucket',
    lazy(() => import(/* webpackChunkName: "connectorIconBitbucket" */ './specs/bitbucket/icon')),
  ],
  [
    '.azure_aks',
    lazy(() => import(/* webpackChunkName: "connectorIconAzureAks" */ './specs/azure_aks/icon')),
  ],
  ['.misp', lazy(() => import(/* webpackChunkName: "connectorIconMisp" */ './specs/misp/icon'))],
  [
    '.google_threat_intelligence',
    lazy(
      () =>
        import(
          /* webpackChunkName: "connectorIconGoogleThreatIntelligence" */ './specs/google_threat_intelligence/icon'
        )
    ),
  ],
  [
    '.gitlab',
    lazy(() => import(/* webpackChunkName: "connectorIconGitlab" */ './specs/gitlab/icon')),
  ],
  [
    '.threatq',
    lazy(() => import(/* webpackChunkName: "connectorIconThreatQ" */ './specs/threatq/icon')),
  ],
  [
    '.elasticsearch',
    lazy(
      () =>
        import(/* webpackChunkName: "connectorIconelasticsearch" */ './specs/elasticsearch/icon')
    ),
  ],
  [
    '.azure_functions',
    lazy(
      () =>
        import(/* webpackChunkName: "connectorIconazurefunctions" */ './specs/azure_functions/icon')
    ),
  ],

  [
    '.aws_rds',
    lazy(() => import(/* webpackChunkName: "connectorIconAwsRds" */ './specs/aws_rds/icon')),
  ],
  [
    '.azure_sql',
    lazy(() => import(/* webpackChunkName: "connectorIconazuresql" */ './specs/azure_sql/icon')),
  ],
  [
    '.solarwinds_platform',
    lazy(
      () =>
        import(
          /* webpackChunkName: "connectorIconSolarWindsPlatform" */ './specs/solarwinds_platform/icon'
        )
    ),
  ],
  [
    '.microsoft_defender_xdr',
    lazy(
      () =>
        import(
          /* webpackChunkName: "connectorIconMicrosoftDefenderXdr" */ './specs/microsoft_defender_xdr/icon'
        )
    ),
  ],
  [
    '.microsoft_defender_endpoint2',
    lazy(
      () =>
        import(
          /* webpackChunkName: "connectorIconMicrosoftDefenderForEndpoint" */ './specs/microsoft_defender_for_endpoint/icon'
        )
    ),
  ],

  [
    '.sophos_central',
    lazy(
      () =>
        import(/* webpackChunkName: "connectorIconsophoscentral" */ './specs/sophos_central/icon')
    ),
  ],
  [
    '.microsoft_sql_server',
    lazy(
      () =>
        import(
          /* webpackChunkName: "connectorIconmicrosoftsqlserver" */ './specs/microsoft_sql_server/icon'
        )
    ),
  ],

  [
    '.google_workspace_admin',
    lazy(
      () =>
        import(
          /* webpackChunkName: "connectorIconGoogleWorkspaceAdmin" */ './specs/google_workspace_admin/icon'
        )
    ),
  ],

  [
    '.oracle',
    lazy(() => import(/* webpackChunkName: "connectorIconOracle" */ './specs/oracle/icon')),
  ],

  [
    '.sentinelone2',
    lazy(
      () => import(/* webpackChunkName: "connectorIconSentinelone2" */ './specs/sentinelone/icon')
    ),
  ],

  ['.redis', lazy(() => import(/* webpackChunkName: "connectorIconredis" */ './specs/redis/icon'))],

  [
    '.postgresql',
    lazy(() => import(/* webpackChunkName: "connectorIconPostgresql" */ './specs/postgresql/icon')),
  ],

  [
    '.trend_vision_one',
    lazy(
      () =>
        import(
          /* webpackChunkName: "connectorIconTrendVisionOne" */ './specs/trend_vision_one/icon'
        )
    ),
  ],

  [
    '.crowdstrike2',
    lazy(
      () => import(/* webpackChunkName: "connectorIconcrowdstrike2" */ './specs/crowdstrike2/icon')
    ),
  ],
  [
    '.cisco_duo',
    lazy(() => import(/* webpackChunkName: "connectorIconCiscoDuo" */ './specs/cisco_duo/icon')),
  ],
  [
    '.cisco_ise',
    lazy(() => import(/* webpackChunkName: "connectorIconCiscoIse" */ './specs/cisco_ise/icon')),
  ],

  [
    '.pingone',
    lazy(() => import(/* webpackChunkName: "connectorIconpingone" */ './specs/pingone/icon')),
  ],
  [
    '.forescout_dex',
    lazy(
      () => import(/* webpackChunkName: "connectorIconforescoutdex" */ './specs/forescout_dex/icon')
    ),
  ],
  [
    '.zscaler',
    lazy(() => import(/* webpackChunkName: "connectorIconzscaler" */ './specs/zscaler/icon')),
  ],
  [
    '.fortigate',
    lazy(() => import(/* webpackChunkName: "connectorIconFortigate" */ './specs/fortigate/icon')),
  ],
  [
    '.onelogin',
    lazy(() => import(/* webpackChunkName: "connectorIconOnelogin" */ './specs/onelogin/icon')),
  ],
  [
    '.palo_alto_ngfw',
    lazy(
      () =>
        import(/* webpackChunkName: "connectorIconPaloAltoNgfw" */ './specs/palo_alto_ngfw/icon')
    ),
  ],
  [
    '.abnormal_security',
    lazy(
      () =>
        import(
          /* webpackChunkName: "connectorIconAbnormalSecurity" */ './specs/abnormal_security/icon'
        )
    ),
  ],
  [
    '.cisco_fmc',
    lazy(() => import(/* webpackChunkName: "connectorIconCiscoFmc" */ './specs/cisco_fmc/icon')),
  ],
  [
    '.f5_big_ip',
    lazy(() => import(/* webpackChunkName: "connectorIconf5bigip" */ './specs/f5_big_ip/icon')),
  ],
  [
    '.cisco_ftd',
    lazy(() => import(/* webpackChunkName: "connectorIconCiscoFtd" */ './specs/cisco_ftd/icon')),
  ],
  [
    '.microsoft_entra_id',
    lazy(
      () =>
        import(
          /* webpackChunkName: "connectorIconMicrosoftEntraId" */ './specs/microsoft_entra_id/icon'
        )
    ),
  ],
  [
    '.microsoft-graph',
    lazy(
      () =>
        import(/* webpackChunkName: "connectorIconMicrosoftGraph" */ './specs/microsoft_graph/icon')
    ),
  ],
  ['.cato', lazy(() => import(/* webpackChunkName: "connectorIconcato" */ './specs/cato/icon'))],
  [
    '.tenable_sc',
    lazy(() => import(/* webpackChunkName: "connectorIcontenablesc" */ './specs/tenable_sc/icon')),
  ],
  [
    '.tenable_vm',
    lazy(() => import(/* webpackChunkName: "connectorIconTenableVm" */ './specs/tenable_vm/icon')),
  ],
  [
    '.cisa_kev',
    lazy(() => import(/* webpackChunkName: "connectorIconCisaKev" */ './specs/cisa_kev/icon')),
  ],
  [
    '.netskope',
    lazy(() => import(/* webpackChunkName: "connectorIconnetskope" */ './specs/netskope/icon')),
  ],
  [
    '.mimecast',
    lazy(() => import(/* webpackChunkName: "connectorIconMimecast" */ './specs/mimecast/icon')),
  ],
  [
    '.supabase',
    lazy(() => import(/* webpackChunkName: "connectorIconSupabase" */ './specs/supabase/icon')),
  ],
  [
    '.cortex_xdr',
    lazy(() => import(/* webpackChunkName: "connectorIconCortexXdr" */ './specs/cortex_xdr/icon')),
  ],
  [
    '.cisco_secure_access',
    lazy(
      () =>
        import(
          /* webpackChunkName: "connectorIconciscosecureaccess" */ './specs/cisco_secure_access/icon'
        )
    ),
  ],
  [
    '.palo_alto_scm',
    lazy(
      () => import(/* webpackChunkName: "connectorIconPaloAltoScm" */ './specs/palo_alto_scm/icon')
    ),
  ],
  [
    '.microsoft_exchange_online',
    lazy(
      () =>
        import(
          /* webpackChunkName: "connectorIconmicrosoftexchangeonline" */ './specs/microsoft_exchange_online/icon'
        )
    ),
  ],
  [
    '.cloudflare',
    lazy(() => import(/* webpackChunkName: "connectorIconCloudflare" */ './specs/cloudflare/icon')),
  ],
  [
    '.qualys',
    lazy(() => import(/* webpackChunkName: "connectorIconqualys" */ './specs/qualys/icon')),
  ],
  ['.nvd', lazy(() => import(/* webpackChunkName: "connectorIconNvd" */ './specs/nvd/icon'))],
  [
    '.check_point_firewall',
    lazy(
      () =>
        import(
          /* webpackChunkName: "connectorIconCheckPointFirewall" */ './specs/check_point_firewall/icon'
        )
    ),
  ],
  [
    '.upwind',
    lazy(() => import(/* webpackChunkName: "connectorIconUpwind" */ './specs/upwind/icon')),
  ],
  ['.ssf', lazy(() => import(/* webpackChunkName: "connectorIconSsf" */ './specs/ssf/icon'))],
  [
    '.proofpoint_tap',
    lazy(
      () =>
        import(/* webpackChunkName: "connectorIconproofpointtap" */ './specs/proofpoint_tap/icon')
    ),
  ],

  [
    '.easyvista_service_manager',
    lazy(
      () =>
        import(
          /* webpackChunkName: "connectorIconEasyVistaServiceManager" */ './specs/easyvista_service_manager/icon'
        )
    ),
  ],
]);
