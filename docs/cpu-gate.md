# CPU gate

The free plan stops a request that uses too much CPU time (Error 1102). Before more features are built, sign-in and session check are measured on the real Cloudflare servers.

## Threshold

Each of the two operations is sent 500 times. It passes only when all of these hold:

- p99 CPU time of at most **8 ms**, over all requests sent,
- every request got the expected answer, and
- no recorded invocation has a status other than `success`, so none exceeded the CPU or resource limit.

The limit is the constant `P99_CPU_LIMIT_MS` in `scripts/cpu-verdict.ts`. No option changes it, and no option measures only one of the operations.

## Method

| Operation     | Request                           | Answer that counts |
| ------------- | --------------------------------- | ------------------ |
| Sign-in       | `POST /api/auth/sign-in/username` | 200 with a cookie  |
| Session check | `GET /api/auth/get-session`       | 200 with the user  |

The script:

1. Runs one analytics query, so a wrong token or account stops it before any request is sent.
2. Derives the password key once, as the browser does, and signs in once. It stops if that fails, so a wrong password does not lock the account.
3. Sends one request at a time, starting one every 3 seconds (`REQUEST_INTERVAL_MS`). No option changes it.
4. Gives each operation its own window, starting on a 5-minute boundary, so no 5-minute or shorter bucket holds both.
5. Reads `workersInvocationsAdaptive` of the [GraphQL Analytics API](https://developers.cloudflare.com/analytics/graphql-api/tutorials/querying-workers-metrics/) for the Worker and the window, one row for each second and status. At this pace a row is one request, and its CPU time quantile is the CPU time of that request.
6. Asks every 30 seconds until every request sent has its row, or until 15 minutes after the end of the window, and then judges the last answer. It judges one single answer and never combines several. A failed query is not an answer. The first operation is read after the second one has been sent, so it usually has one answer to judge. If no query has succeeded by the deadline, the script stops after at least three attempts.

### The p99

The p99 is the nearest rank over the requests **sent**: put the CPU times in ascending order and take the one at position 0.99 x sent, rounded up. For 500 requests that is position 495.

The analytics does not record every request. Rows get lost even when nothing is sampled: on 2026-12-29 on the test Worker, 200 requests sent 3 seconds apart were all answered with a sample interval of 1, and each window still held 199. The [adaptive sampling](https://developers.cloudflare.com/analytics/graphql-api/sampling/) of this data drops more when requests are sent fast.

So a request that was sent and has no row counts as **slower than every recorded one**. Lost data therefore never helps: with no other traffic in the window, the figure is never lower than the p99 of the requests sent. Of 500 requests, up to 5 may be unrecorded, and each takes one of the 5 places above position 495. With 6 or more, position 495 is an unrecorded request, the p99 is unbounded and there is no verdict.

### Unit

The GraphQL schema describes `cpuTimeP50` and its siblings as microseconds (introspection of `AccountWorkersInvocationsAdaptiveQuantiles`). The script prints them in milliseconds, with the microseconds beside.

## Run it

Needed:

- The test environment, deployed, with a lecturer account that has a password ([deploy.md](deploy.md#test-environment)).
- An API token of its own, with the single permission **Account, Account Analytics, Read** ([how to create it](https://developers.cloudflare.com/analytics/graphql-api/getting-started/authentication/api-token-auth/)). The token of the deploy workflow cannot read analytics. `cf` has no command for this query, so the login of `cf auth login` is not used. The query works against the real API with a token that has only this permission. Do not store this token in GitHub.
- No other traffic to the Worker while it runs, the phone and laptop check included. The script detects other traffic only when two requests fall in one second or when there are more rows than requests sent.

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

The password and the token come from the environment only and are never printed. `--requests <n>` raises the number of requests per operation; fewer than 500 is refused.

Sending takes 50 minutes: 500 requests, one every 3 seconds, for each of the two operations. With the waits for the two windows and for the analytics, a run takes at most about 77 minutes. The script prints both figures before it sends, so start it where it can run that long. It leaves one session in the database for each sign-in.

## Read the result

For each operation the script prints the window, the requests sent, answered, recorded and unrecorded, the p50 and the slowest of the recorded ones, how many of them were above 8 ms and above 10 ms, the p99 by the rule above, and `PASS`, `FAIL` or `NO VERDICT` with its reasons. It ends with `CPU gate:` and the same three words: `FAIL` when an operation failed, otherwise `NO VERDICT` when one has no verdict. The exit code is 0 for `PASS` and 1 for everything else.

| Verdict      | Reason                                      | Meaning                                             |
| ------------ | ------------------------------------------- | --------------------------------------------------- |
| `FAIL`       | CPU p99 above 8 ms                          | The gate failed                                     |
| `FAIL`       | invocations exceeded the CPU limit          | The gate failed                                     |
| `FAIL`       | invocations did not succeed                 | A recorded status other than `success`              |
| `FAIL`       | only some requests got the expected answer  | Find out why before reading the CPU times           |
| `NO VERDICT` | p99 is unbounded                            | Too many requests unrecorded, 6 or more of 500      |
| `NO VERDICT` | other traffic: rows not for exactly one     | Two requests in one second, which the pace excludes |
| `NO VERDICT` | other traffic: more rows than requests sent | Something else called the Worker                    |
| `NO VERDICT` | no analytics query was answered             | Check the token, the account id and the network     |

Other traffic and an unanswered query give `NO VERDICT` whatever else is listed, because the figures are not those of the run. An error that stops the script, such as a refused first query or sign-in, also ends with `CPU gate: NO VERDICT`.

`NO VERDICT` is not a pass. A run is valid only as a whole, so run both operations again.

## When the gate fails

On `FAIL` the run stops. The owner gets the figures and a proposal for making the server leaner, and decides what happens next. The threshold is not loosened.

## Results

### 2026-12-30, test environment: sign-in passed the rule of the owner

Sign-in had gained a fourth database query since the first measurement, so it was measured again, at commit e081b59. Before any figure was known, the owner set the rule for this run: 500 sign-ins, all answered as expected, none stopped for its CPU time, at least 95% recorded, and a p99 of the **recorded** ones of at most 8 ms. The session check was not measured.

| Operation | Answered   | Recorded    | p50 of the recorded | p99 of the recorded | Recorded above 8 ms | Slowest recorded |
| --------- | ---------- | ----------- | ------------------- | ------------------- | ------------------- | ---------------- |
| Sign-in   | 500 of 500 | 481 (96.2%) | 3.25 ms             | 6.30 ms             | 2                   | 17.04 ms         |

The sign-ins went out in two windows, because the computer ran out of memory and stopped the script after 471 of them: 23:20 to 23:44 and 23:47 to 23:49 UTC on 2026-12-29. No CPU figure had been read when the other 29 were sent, and all 500 were judged together. The CPU time of the 19 unrecorded sign-ins is unknown.

`scripts/measure-cpu.ts` still applies its own, stricter rule, which counts an unrecorded request as the slowest. By that rule this run has no verdict.

### 2026-12-29, test environment: accepted by the owner

The script answered `NO VERDICT`. All 1,000 requests got the expected answer, but the analytics recorded only 494 of the 500 of each operation, and the rule allows 5 lost rows.

| Operation     | Recorded | p50 of the recorded | p99 of the recorded | Recorded above 8 ms | Slowest recorded |
| ------------- | -------- | ------------------- | ------------------- | ------------------- | ---------------- |
| Sign-in       | 494      | 3.04 ms             | 6.76 ms             | 1                   | 10.42 ms         |
| Session check | 494      | 2.41 ms             | 6.57 ms             | 2                   | 19.23 ms         |

The windows were 08:35 to 09:01 and 09:05 to 09:31 UTC. No recorded invocation exceeded the CPU limit.

After seeing these figures, the owner accepted the p99 of the recorded requests as passing the gate. The CPU time of the 12 unrecorded requests is unknown. The limit stayed at 8 ms, and the rule in the script did not change.

The lost rows were scattered over both windows and did not appear in a later query. At about 1.2% lost, the rule cannot give a verdict for any number of requests, because a p99 leaves room for 1%. Settle that before measuring again.
