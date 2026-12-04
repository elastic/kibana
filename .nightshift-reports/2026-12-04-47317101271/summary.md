# Nightshift stack bring-up

Result: **passed** on 2026-12-04 UTC. Branch: `nightshift-e2e/47317101271` from `eb40f315adae`.

| Step | Result | Elapsed time |
| --- | --- | ---: |
| 1. Set River proxy in setup and Kibana shells | Passed | <1s per shell |
| 2. Stop default Elasticsearch and Kibana services | Passed | <1s total |
| 3. Start serverless observability Elasticsearch and check cluster health | Passed | ~2m, including cleanup and retry |
| 4. Register EIS with `scripts/eis.js` | Passed; API key successfully set in Cloud Connected Mode | ~10s to success message |
| 5. Write Nightshift config with `--river --skip-connector` | Passed | ~12s to success message |
| 6. Start Kibana and check `/api/status` | Passed; overall status `available` | ~41s |
| 7. Finish setup with `--river --connector-only` | Passed; printed “Nightshift is ready for ORCA investigations” | ~40s |
| 8. Check Nightshift availability | Passed | 0.16s |

Final availability response: `{"available":true}`.

The supplied HTTP Elasticsearch health probe received an empty reply because this serverless image serves HTTPS on port 9200. The same authenticated probe over HTTPS returned HTTP 200 with cluster status `green` and two nodes. An initial Elasticsearch run left containers behind; its retry cleaned them up, and the next run started the cluster successfully. EIS registration and both setup commands printed their success messages but then stayed open while CI stats retried a self-signed certificate error; those completed setup processes were stopped. Kibana startup also logged errors from unrelated background tasks, while `/api/status` and Nightshift availability both succeeded.
