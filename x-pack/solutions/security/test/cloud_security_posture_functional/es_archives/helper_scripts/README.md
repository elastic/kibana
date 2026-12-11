# Helper Scripts 

## contextual_flyout_setup.sh

This script helps user loads some Vulnerabilities, Misconfigurations, as well as Alerts associated with those Vulnerabilities and Misconfigurations. This is all done by loading the **es_archiver** file. The script will also update the timestamp field so it matches the current timestamp to make sure everything is within the retention period. This is done by doing an API request to the **_update_by_query** endpoint on **es** to update the timestamp

To run this script, dev can just navigate to `kibana/x-pack/solutions/security/test/cloud_security_posture_functional/es_archives/helper_scripts/contextual_flyout_setup.sh` and then run:

```bash
bash contextual_flyout_setup.sh
```

## load_logsdb_columnar_archives.sh

Loads the graph test archives with the log data streams in `logsdb_columnar` index mode and the alert documents stored with a flat `_source`, for manual testing. The FTR suites build this variant at run time from the regular archives, so there are no separate `*_logsdb_columnar` copies of the log archives or alert mappings.

- `logs_okta_system`, `logs_gcp_audit`: installs the archive's index template with `index.mode` set to `logsdb_columnar` (replacing a previous load), then loads only its documents.
- `security_alerts_modified_mappings`, `security_alerts_ecs_only_mappings`: loads the regular archive, then indexes the flat `_source` documents of its `*_logsdb_columnar` folder over it.

```bash
bash load_logsdb_columnar_archives.sh logs_gcp_audit security_alerts_modified_mappings
bash load_logsdb_columnar_archives.sh all
```

`ES_URL` and `KIBANA_URL` default to `http://elastic:changeme@localhost:9200` and `http://elastic:changeme@localhost:5601`.
