# gh-glance efficiency measurement

- Workload: sustained-hour, 3600000 simulated ms
- Runtime: v24.19.0 (darwin/arm64)
- Oracle requests: 2017 (1528 data, 489 observer)
- Actions REST data responses: 39 200, 1299 304
- Oracle charged cost: 453 core, 425 GraphQL
- Acquisition proven cost: 45 core, 366 GraphQL
- Quota-authoritative outstanding core: 1
- Observer calls/combined charged units: 489/467
- Source-to-display p50/p95: 3597/19001.5859375 ms
- Eligible query maximum overdue: 61100 ms (pass)
- Worst query: mixed-tabs acme/other/actions generation 1
- Shared follower-delivery delay p50/p95: 100/100 ms
- Baseline comparison: incompatible
- Improvement: not claimed (workload, measurement-method)
- Compatible startup slice: compatible
- Compatible startup request improvement: 50%

The Phase 1 sample is an eight-second legacy Actions-only PTY capture; this is an accelerated sustained-hour production-policy run. No numeric improvement is claimed.

## Hidden list keys

The simulated panes check every 30 seconds when the governor admits the read.

| Scenario | Result | Key reads | Key points | Row reads |
| --- | --- | ---: | ---: | ---: |
| K1 | Pass | 120 | 120 | 26 |
| K2 | Pass | 60 | 60 | 2 |
| K3 | Pass | 120 | 120 | 16 |
| K4 | Pass | 120 | 120 | 77 |
| K5 | Pass | 80 | 80 | 10 |
| K6 | Pass | 114 | 114 | 10 |
| K7 | Pass | 121 | 121 | 6 |
| K8 | Pass | 120 | 120 | 8 |
| K9 | Pass | 120 | 120 | 64 |
| K10 | Pass | 120 | 120 | 8 |

The panes detected 40 single changes. Detection took 27287 ms at the 95th percentile and 28848 ms at most. The list that changed every 10 seconds fetched its rows 10 times in 20 minutes.

The governor granted 0 requests below the reserve. The first key read after the reset took 1459 ms to start.
