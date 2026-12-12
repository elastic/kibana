/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SecurityService } from '@kbn/ftr-common-functional-services';

export const testUsers: {
  [rollName: string]: {
    username: string;
    password: string;
    permissions?: any;
    // Elasticsearch privileges of the role, for users that need more than Kibana feature access.
    elasticsearch?: { cluster?: string[] };
  };
} = {
  fleet_all_int_all: {
    permissions: {
      feature: {
        fleetv2: ['all'],
        fleet: ['all'],
      },
      spaces: ['*'],
    },
    username: 'fleet_all_int_all',
    password: 'changeme',
  },
  fleet_all_int_all_default_space_only: {
    permissions: {
      feature: {
        fleetv2: ['all'],
        fleet: ['all'],
      },
      spaces: ['default'],
    },
    username: 'fleet_all_int_all_default_space_only',
    password: 'changeme',
  },
  fleet_read_only: {
    permissions: {
      feature: {
        fleetv2: ['read'],
      },
      spaces: ['*'],
    },
    username: 'fleet_read_only',
    password: 'changeme',
  },
  fleet_minimal_all_only: {
    permissions: {
      feature: {
        fleetv2: ['minimal_all'],
      },
      spaces: ['*'],
    },
    username: 'fleet_minimal_all_only',
    password: 'changeme',
  },
  fleet_minimal_read_only: {
    permissions: {
      feature: {
        fleetv2: ['minimal_read'],
      },
      spaces: ['*'],
    },
    username: 'fleet_minimal_read_only',
    password: 'changeme',
  },
  fleet_agents_read_only: {
    permissions: {
      feature: {
        fleetv2: ['agents_read'],
      },
      spaces: ['*'],
    },
    username: 'fleet_agents_read_only',
    password: 'changeme',
  },
  fleet_agents_all_only: {
    permissions: {
      feature: {
        fleetv2: ['agents_all'],
      },
      spaces: ['*'],
    },
    username: 'fleet_agents_all_only',
    password: 'changeme',
  },
  fleet_settings_read_only: {
    permissions: {
      feature: {
        fleetv2: ['settings_read'],
      },
      spaces: ['*'],
    },
    username: 'fleet_settings_read_only',
    password: 'changeme',
  },
  fleet_settings_all_only: {
    permissions: {
      feature: {
        fleetv2: ['settings_all'],
      },
      spaces: ['*'],
    },
    username: 'fleet_settings_all_only',
    password: 'changeme',
  },
  fleet_settings_all_int_all_only: {
    permissions: {
      feature: {
        fleetv2: ['settings_all'],
        fleet: ['all'],
      },
      spaces: ['*'],
    },
    username: 'fleet_settings_all_int_all_only',
    password: 'changeme',
  },
  fleet_generate_report_only: {
    permissions: {
      feature: {
        fleetv2: ['generate_report'],
      },
      spaces: ['*'],
    },
    username: 'fleet_generate_report_only',
    password: 'changeme',
  },
  fleet_generate_report_agents_read_only: {
    permissions: {
      feature: {
        fleetv2: ['generate_report', 'agents_read'],
      },
      spaces: ['*'],
    },
    username: 'fleet_generate_report_agents_read_only',
    password: 'changeme',
  },
  fleet_agent_policies_read_only: {
    permissions: {
      feature: {
        fleetv2: ['agent_policies_read'],
      },
      spaces: ['*'],
    },
    username: 'fleet_agent_policies_read_only',
    password: 'changeme',
  },
  fleet_agent_policies_read_int_read: {
    permissions: {
      feature: {
        fleetv2: ['agent_policies_read'],
        fleet: ['read'],
      },
      spaces: ['*'],
    },
    username: 'fleet_agent_policies_read_int_read',
    password: 'changeme',
  },
  fleet_agent_policies_all_only: {
    permissions: {
      feature: {
        fleetv2: ['agent_policies_all'],
      },
      spaces: ['*'],
    },
    username: 'fleet_agent_policies_all_only',
    password: 'changeme',
  },
  // Matches the preconfiguration reset route's required privileges:
  // Agents: All + Agent policies: All + Settings: All + Integrations: Read.
  fleet_reset_preconfig_role: {
    permissions: {
      feature: {
        fleetv2: ['agents_all', 'agent_policies_all', 'settings_all'],
        fleet: ['read'],
      },
      spaces: ['*'],
    },
    username: 'fleet_reset_preconfig_role',
    password: 'changeme',
  },
  fleet_agent_policies_all_and_agents_all_only: {
    permissions: {
      feature: {
        fleetv2: ['agent_policies_all', 'agents_all'],
      },
      spaces: ['*'],
    },
    username: 'fleet_agent_policies_all_and_agents_allonly',
    password: 'changeme',
  },
  fleet_agent_policies_all_and_settings_all_only: {
    permissions: {
      feature: {
        fleetv2: ['agent_policies_all', 'settings_all'],
      },
      spaces: ['*'],
    },
    username: 'fleet_agent_policies_all_and_settings_all_only',
    password: 'changeme',
  },
  setup: {
    permissions: {
      feature: {
        fleetv2: ['all', 'setup'],
        fleet: ['all'],
      },
      spaces: ['*'],
    },
    username: 'setup',
    password: 'changeme',
  },
  fleet_no_access: {
    permissions: {
      feature: {
        dashboards: ['read'],
      },
      spaces: ['*'],
    },
    username: 'fleet_no_access',
    password: 'changeme',
  },
  fleet_all_only: {
    permissions: {
      feature: {
        fleetv2: ['all'],
      },
      spaces: ['*'],
    },
    username: 'fleet_all_only',
    password: 'changeme',
  },
  fleet_all_int_read: {
    permissions: {
      feature: {
        fleetv2: ['all'],
        fleet: ['read'],
      },
      spaces: ['*'],
    },
    username: 'fleet_all_int_read',
    password: 'changeme',
  },
  integr_all_only: {
    permissions: {
      feature: {
        fleet: ['all'],
      },
      spaces: ['*'],
    },
    username: 'integr_all',
    password: 'changeme',
  },
  fleet_all_int_all_siem_all: {
    permissions: {
      feature: {
        fleetv2: ['all'],
        fleet: ['all'],
        siemV5: ['all'],
        securitySolutionRulesV4: ['all'],
      },
      spaces: ['*'],
    },
    username: 'fleet_all_int_all_siem_all',
    password: 'changeme',
  },
  fleet_all_int_all_assistant_all: {
    permissions: {
      feature: {
        fleetv2: ['all'],
        fleet: ['all'],
        securitySolutionAssistant: ['all'],
      },
      spaces: ['*'],
    },
    username: 'fleet_all_int_all_assistant_all',
    password: 'changeme',
  },
  fleet_all_int_all_siem_all_ml_all: {
    permissions: {
      feature: {
        fleetv2: ['all'],
        fleet: ['all'],
        siemV5: ['all'],
        securitySolutionRulesV4: ['all'],
        ml: ['all'],
      },
      spaces: ['*'],
    },
    username: 'fleet_all_int_all_siem_all_ml_all',
    password: 'changeme',
  },
  // Has SIEM (rules-all) only in the default Space — used to verify that uploading into a Space
  // where the caller lacks the gated-asset privilege is rejected even when the same user holds
  // the privilege in the primary (default) Space.
  fleet_all_int_all_siem_default_only: {
    permissions: {
      feature: {
        fleetv2: ['all'],
        fleet: ['all'],
        siemV5: ['all'],
        securitySolutionRulesV4: ['all'],
      },
      spaces: ['default'],
    },
    username: 'fleet_all_int_all_siem_default_only',
    password: 'changeme',
  },
  // Can write dashboards, but has no Elasticsearch privileges.
  fleet_all_int_all_dashboard_all: {
    permissions: {
      feature: {
        fleetv2: ['all'],
        fleet: ['all'],
        dashboard_v2: ['all'],
      },
      spaces: ['*'],
    },
    username: 'fleet_all_int_all_dashboard_all',
    password: 'changeme',
  },
  // Can manage ILM policies, but has no saved-object privileges beyond Fleet.
  fleet_all_int_all_manage_ilm: {
    permissions: {
      feature: {
        fleetv2: ['all'],
        fleet: ['all'],
      },
      spaces: ['*'],
    },
    elasticsearch: { cluster: ['manage_ilm'] },
    username: 'fleet_all_int_all_manage_ilm',
    password: 'changeme',
  },
  // Same as above, but only in the default space: the Elasticsearch privileges are not scoped to a
  // space, so a role limited to some spaces must still pass the Elasticsearch part of the check.
  fleet_all_int_all_manage_ilm_default_only: {
    permissions: {
      feature: {
        fleetv2: ['all'],
        fleet: ['all'],
      },
      spaces: ['default'],
    },
    elasticsearch: { cluster: ['manage_ilm'] },
    username: 'fleet_all_int_all_manage_ilm_default_only',
    password: 'changeme',
  },
};

export const setupTestUsers = async (security: SecurityService, spaceAwarenessEnabled = false) => {
  for (const roleName in testUsers) {
    if (!spaceAwarenessEnabled && roleName === 'fleet_all_int_all_default_space_only') {
      continue;
    }
    if (Object.hasOwn(testUsers, roleName)) {
      const user = testUsers[roleName];

      if (user.permissions) {
        await security.role.create(roleName, {
          kibana: [user.permissions],
          ...(user.elasticsearch ? { elasticsearch: user.elasticsearch } : {}),
        });
      }

      await security.user.create(user.username, {
        password: user.password,
        roles: [roleName],
        full_name: user.username,
      });
    }
  }
};
