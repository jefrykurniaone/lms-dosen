# CPU gate

The free plan stops a request that uses too much CPU time (Error 1102). Before more features are built, sign-in and session check are measured on the real Cloudflare servers.

## Threshold

For each of the two operations, over at least 200 requests:

- p99 CPU time of at most **8 ms**, and
- no invocation that exceeded the CPU or resource limit.

The limit is the constant `P99_CPU_LIMIT_MS` in `scripts/measure-cpu.ts`. No option changes it.

## Method

| Operation     | Request                           | Answer that counts |
| ------------- | --------------------------------- | ------------------ |
| Sign-in       | `POST /api/auth/sign-in/username` | 200 with a cookie  |
| Session check | `GET /api/auth/get-session`       | 200 with the user  |

The script:

1. Runs one analytics query, so a wrong token or account stops it before any request is sent.
2. Derives the password key once, as the browser does, and signs in once. It stops if that fails, so a wrong password does not lock the account.
3. Sends the requests of each operation two at a time. Five sign-ins of one account in flight would lock it.
4. Gives each operation its own window, starting on a 5-minute boundary, so no 5-minute or shorter bucket holds both.
5. Reads `workersInvocationsAdaptive` of the [GraphQL Analytics API](https://developers.cloudflare.com/analytics/graphql-api/tutorials/querying-workers-metrics/) for the Worker and the window: the number of invocations, their status, `cpuTimeP50` and `cpuTimeP99`. It asks every 30 seconds, for up to 20 minutes per operation, until the count reaches the number sent.

The script reads the CPU times as microseconds. Cloudflare's guide to these metrics does not state the unit, so before recording the first result, compare it with **CPU time P99** on the Metrics tab of the Worker, which is in milliseconds. A figure that differs by a factor of 1,000 is not a result.

## Run it

Needed:

- The test environment, deployed, with a lecturer account that has a password ([deploy.md](deploy.md#test-environment)).
- An API token of its own, with the single permission **Account, Account Analytics, Read** ([how to create it](https://developers.cloudflare.com/analytics/graphql-api/getting-started/authentication/api-token-auth/)). The token of the deploy workflow cannot read analytics. `cf` has no command for this query, so the login of `cf auth login` is not used. Do not store this token in GitHub.
- No other traffic to the Worker while it runs, the phone and laptop check included.

```bash
read -rs MEASURE_PASSWORD && export MEASURE_PASSWORD    # the account's password
read -rs analytics_token                                # the analytics token

CLOUDFLARE_API_TOKEN="$analytics_token" CLOUDFLARE_ACCOUNT_ID=<account id> \
  node scripts/measure-cpu.ts \
  --origin https://lms-dosen-uji.<subdomain>.workers.dev \
  --worker lms-dosen-uji \
  --username <username>

unset MEASURE_PASSWORD analytics_token
```

The password and the token come from the environment only and are never printed. `--requests <n>` raises the number of requests per operation; fewer than 200 is refused.

A run takes at least 10 minutes, mostly waiting for the windows and the analytics. It leaves one session in the database for each sign-in.

## Read the result

The script prints the window, the counts, p50, p99 and `PASS` or `FAIL` for each operation, and ends with `CPU gate: PASS` (exit code 0) or `CPU gate: FAIL` (exit code 1).

| Reason of a `FAIL`             | Meaning                                                             |
| ------------------------------ | ------------------------------------------------------------------- |
| CPU p99 above 8 ms             | The gate failed                                                     |
| Invocations exceeded the limit | The gate failed                                                     |
| Unexpected answers             | A request failed. Find out why before reading the CPU times         |
| Incomplete metrics             | No verdict. The analytics did not show every request in time        |
| More counted than sent         | No verdict. Other traffic was in the window, or the count is scaled |
| Sampled window                 | No verdict. The figures come from a part of the requests            |

The analytics data is [adaptively sampled](https://developers.cloudflare.com/analytics/graphql-api/sampling/): a count can be an estimate, scaled up from the events that were kept, and `sampleInterval` above 1 shows it. This volume is not expected to be sampled. When it is, or when the measurement is incomplete for another reason, it does not pass. Run it again.

## When the gate fails

The run stops. The owner gets the figures and a proposal for making the server leaner, and decides what happens next. The threshold is not loosened.

## Results

No measurement has been made yet. The analytics query has not yet run against the real API.
