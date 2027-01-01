# CPU gate

The free plan stops a request that uses too much CPU time (Error 1102). Before more features are built, sign-in and session check are measured on the real Cloudflare servers.

File upload and download have a rule of their own, in [File upload and download](#file-upload-and-download), and so do [the three score addresses](#scores). Everything before those sections is about sign-in and session check.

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

## File upload and download

A file of 25 MB passes through the Worker in both directions. `scripts/measure-files.ts` measures what that costs on the real servers. With `--megabytes` it sends smaller files instead.

### Rule

Set by the owner on 2026-12-30. Upload and download are judged apart, and each passes only when all of these hold:

- 100 requests were sent and all got the expected answer,
- Cloudflare stopped none of them,
- at least **95** are recorded in the analytics, and
- at most **2** of the recorded ones are above **8 ms** of CPU time.

With fewer than 95 recorded, or with other traffic, there is no verdict, and no verdict is not a pass. The rule is in `scripts/file-cpu-verdict.ts`. No option changes it. It does not change the rule for sign-in above.

**The rule of the owner is decided from files of 25 MB only**, the largest file the app accepts and the size the script sends by default. A run with `--megabytes` applies the same limits and ends with the same verdicts, but it only shows how much the size of the file matters. A `PASS` at a smaller size does not pass the gate.

### Method

| Operation | Request                                                  | Answer that counts                     |
| --------- | -------------------------------------------------------- | -------------------------------------- |
| Upload    | `POST /api/sections/{sectionId}/files` with a sample PDF | 201 with a file id and the size sent   |
| Download  | `GET /api/sections/{sectionId}/files/{fileId}`           | 200, read to the end, of the same size |

The script:

1. Prints what it is about to send and how long that takes.
2. Runs one analytics query, signs in once and reads the material list of the Kelas. A wrong token, password or Kelas, or a Worker without the material endpoint, stops it before any file is sent.
3. Sends 100 uploads one at a time, starting them at least 3 seconds apart, in a window that starts on a 5-minute boundary. After the PDF header the bytes are random, so nothing on the way can compress them.
4. Waits until the upload window has ended, deletes all uploaded files but one, and makes one material from that one. Neither is in a window.
5. Downloads that file 100 times in a window of its own.
6. Reads the analytics of both windows as for sign-in: every 30 seconds until all 100 have their row, or until 15 minutes after the end of the window. A window lasts as long as the requests in it did.

One file request may take up to 5 minutes, which needs about 0.7 Mbit/s. A request that takes longer is given up on, and then there is no verdict, unless something else already fails the run.

### Run it

Needed:

- The test environment, deployed with its file bucket and all migrations ([deploy.md](deploy.md#test-environment)).
- A lecturer account that has a password, and a Kelas of that lecturer made for this measurement. Its id is the last part of the address of the Kelas page.
- The analytics token described in [Run it](#run-it) above.
- For files of 25 MB, at least 2.5 GB free in the file storage of the app, and a connection that can carry 2.5 GB in each direction.
- No other traffic to the Worker while it runs.

```bash
read -rs MEASURE_PASSWORD && export MEASURE_PASSWORD    # the account's password
read -rs analytics_token                                # the analytics token

CLOUDFLARE_API_TOKEN="$analytics_token" CLOUDFLARE_ACCOUNT_ID=<account id> \
  node scripts/measure-files.ts \
  --origin https://lms-dosen-uji.<subdomain>.workers.dev \
  --worker lms-dosen-uji \
  --username <username> \
  --section <Kelas id>

unset MEASURE_PASSWORD analytics_token
```

| Option               | Meaning                                                                 |
| -------------------- | ----------------------------------------------------------------------- |
| `--megabytes <1-25>` | Size of every file, a whole number of 1,000,000 bytes. 25 when left out |

The option changes the amount of data and the estimate printed at the start. The free space needed is 100 times the size, so 0.5 GB for files of 5 MB. The report names the size.

At 25 MB per file and 10 Mbit/s in each direction, sending takes about 67 minutes, and the waits for the windows and the analytics add at most 27. A slower connection takes longer.

**What stays behind.** One material and its file, which the script names. Remove them after the measurement, because the free 10 GB of R2 is shared by the whole account.

**When a run breaks off.** The script deletes the uploads it has not used and prints the ids of those it could not delete. Stopped with Ctrl-C, or by closing the terminal, it only prints the ids. An upload that got no answer may still have stored a file that the script cannot name; the app removes it at an upload more than 24 hours later.

### Read the result

The script prints the size of the files. For each operation it prints the window, the requests sent, answered and given up on, the recorded ones with their p50, p99 and slowest CPU time, how many were above 8 ms, and `PASS`, `FAIL` or `NO VERDICT` with its reasons. It ends with `File CPU gate:`, which is `FAIL` when one operation failed, otherwise `NO VERDICT` when one has no verdict or was not measured. The exit code is 0 for `PASS` and 1 for everything else.

| Verdict      | Reason                                        | Meaning                                                  |
| ------------ | --------------------------------------------- | -------------------------------------------------------- |
| `FAIL`       | requests did not get the expected answer      | Find out why first: a broken connection reads like this  |
| `FAIL`       | invocations were stopped by Cloudflare        | The gate failed                                          |
| `FAIL`       | invocations did not succeed                   | A recorded status other than `success`                   |
| `FAIL`       | recorded above 8 ms                           | 3 or more, so the gate failed                            |
| `NO VERDICT` | requests took longer than the script waits    | The connection is too slow or broke                      |
| `NO VERDICT` | only some recorded, at least 95 are needed    | Too many rows lost. Run both again                       |
| `NO VERDICT` | other traffic                                 | Something else called the Worker, or two calls in 1 s    |
| `NO VERDICT` | no analytics query was answered               | Check the token, the account id and the network          |
| `NO VERDICT` | `download not measured`, printed before these | No upload gave a file, or the material could not be made |

Other traffic and an unanswered query give `NO VERDICT` whatever else is listed. Otherwise a `FAIL` reason wins over too few recorded rows. When the gate fails, the run stops and the owner decides, as for sign-in.

### Results

#### 2026-12-31, test environment: upload of 25 MB still failed the rule, accepted by the owner

Measured again at commit 609b234, after the SQL text of these requests was built once instead of on every request. Both sizes went out in one series, 25 MB first. The order, and that only 25 MB decides, were set before any figure was known.

| Size  | Operation | Answered   | Recorded | p50 of the recorded | p99 of the recorded | Recorded above 8 ms | Slowest recorded | Verdict |
| ----- | --------- | ---------- | -------- | ------------------- | ------------------- | ------------------- | ---------------- | ------- |
| 25 MB | Upload    | 100 of 100 | 98       | 5.10 ms             | 15.68 ms            | 5                   | 15.68 ms         | `FAIL`  |
| 25 MB | Download  | 100 of 100 | 100      | 3.46 ms             | 5.83 ms             | 0                   | 6.00 ms          | `PASS`  |
| 5 MB  | Upload    | 100 of 100 | 99       | 4.25 ms             | 7.34 ms             | 0                   | 7.34 ms          | `PASS`  |
| 5 MB  | Download  | 100 of 100 | 97       | 3.21 ms             | 6.10 ms             | 0                   | 6.10 ms          | `PASS`  |

The windows were 17:55 to 18:09, 18:15 to 18:24, 18:25 to 18:31 and 18:35 to 18:41 UTC on 2026-12-30. Cloudflare stopped none of the 400 requests. The CPU time of the 6 unrecorded ones is unknown.

Of the uploads of 25 MB, 3 were above 10 ms. Two of the five above 8 ms were the first and the fourth recorded one, soon after the deploy. The p50 of an upload of 25 MB was 0.85 ms above that of 5 MB, less than the 1 ms that was set beforehand as the sign that size matters. Why only the larger uploads had slow ones is not settled: the size and the earlier start both differ. Sizes between 5 and 25 MB were not measured.

The rule was not met: 5 of the 100 uploads of 25 MB were recorded above 8 ms, and it allows 2. After seeing these figures, the owner accepted the result and kept the file limit at 25 MB. The rule itself did not change. Cloudflare [allows a Worker to run over its limit infrequently](https://developers.cloudflare.com/workers/platform/limits/#cpu-time) and stops one that does so consistently, so a large upload may now and then fail and have to be sent again.

#### 2026-12-30, test environment: upload failed the rule, download passed

Measured at commit 1b3b4ea with one lecturer account. No file was larger or smaller than 25,000,000 bytes.

| Operation | Answered   | Recorded | p50 of the recorded | p99 of the recorded | Recorded above 8 ms | Slowest recorded | Verdict |
| --------- | ---------- | -------- | ------------------- | ------------------- | ------------------- | ---------------- | ------- |
| Upload    | 100 of 100 | 100      | 6.96 ms             | 14.44 ms            | 25                  | 27.93 ms         | `FAIL`  |
| Download  | 100 of 100 | 100      | 4.92 ms             | 8.67 ms             | 2                   | 14.26 ms         | `PASS`  |

The windows were 12:30 to 12:44 and 12:50 to 12:59 UTC. Of the uploads, 8 were above 10 ms, the limit of the free plan. Cloudflare stopped none of them, and all 100 files were stored. That is no promise that it never will.

The body is handed to R2 as it arrives, and no code of the app reads it. How much of the time belongs to the size of the file, and how much to the checks and queries around it, was not measured.

## Scores

The score table of a Kelas with 100 students, saving one score and a student's own scores are measured on a Kelas made for this and removed afterwards. `scripts/sample-class.ts` makes it and `scripts/measure-scores.ts` measures it.

### Rule

Set by the owner on 2026-12-31. The three operations are judged apart, and each passes only when all of these hold:

- 100 requests were sent and all got the expected answer,
- Cloudflare stopped none of them,
- at least **95** are recorded in the analytics, and
- at most **2** of the recorded ones are above **8 ms** of CPU time.

It is the rule for [files](#file-upload-and-download), applied by the same code in `scripts/file-cpu-verdict.ts`. No option changes it. With fewer than 95 recorded, or with other traffic, there is no verdict, and no verdict is not a pass.

### Method

| Operation            | Request                                                                       | Answer that counts                    |
| -------------------- | ----------------------------------------------------------------------------- | ------------------------------------- |
| Open the score table | `GET /api/sections/{sectionId}/scores`                                        | 200 with 100 students, 12 assessments |
| Save one score       | `PUT /api/sections/{sectionId}/assessments/{assessmentId}/scores/{studentId}` | 200 with the number that was sent     |
| Open own scores      | `GET /api/sections/{sectionId}/scores/mine`, signed in as a student           | 200 with 12 assessments               |

The number saved differs in every request, so each one also writes to the history of the score.

The measurement script:

1. Reads the file that the preparation wrote, and stops if it does not list 100 students and 12 assessments.
2. Runs one analytics query, signs in as the lecturer and as one student, and reads both score addresses once. It stops if the Kelas itself does not have 100 students and 12 assessments, or if the deployed app has no `scores/mine`.
3. Sends each operation 100 times, one request every 3 seconds, in a window of its own that starts on a 5-minute boundary.
4. Reads the analytics of each window as for sign-in, then signs the lecturer out after the last window has ended.

Both scripts accept only the test environment, `https://lms-dosen-uji.<subdomain>.workers.dev`, and refuse production and every other address. The preparation also accepts `localhost` and `127.0.0.1`, to try it on a local server.

### Run it

Needed:

- The test environment, deployed with all migrations ([deploy.md](deploy.md#test-environment)), with a lecturer account that has a password.
- The analytics token described in [Run it](#run-it) above, and a `cf` login that may write to the database `lms-dosen-uji`.
- One checkout for all three steps, because they share the folder `.scratch/sample-class/`. Git ignores it.
- No other traffic to the Worker while it measures.

**1. Count the rows**, to compare after the cleaning:

```bash
count_sql="select (select count(*) from accounts) as accounts, (select count(*) from assessment_links) as assessment_links, (select count(*) from assessments) as assessments, (select count(*) from assignment_attachments) as assignment_attachments, (select count(*) from assignment_group_members) as assignment_group_members, (select count(*) from assignment_groups) as assignment_groups, (select count(*) from assignments) as assignments, (select count(*) from courses) as courses, (select count(*) from d1_migrations) as d1_migrations, (select count(*) from enrollments) as enrollments, (select count(*) from file_upload_counts) as file_upload_counts, (select count(*) from files) as files, (select count(*) from grading_components) as grading_components, (select count(*) from grading_schemes) as grading_schemes, (select count(*) from group_scores) as group_scores, (select count(*) from materials) as materials, (select count(*) from programs) as programs, (select count(*) from score_changes) as score_changes, (select count(*) from scores) as scores, (select count(*) from sections) as sections, (select count(*) from sessions) as sessions, (select count(*) from setup_links) as setup_links, (select count(*) from student_import_batches) as student_import_batches, (select count(*) from submission_items) as submission_items, (select count(*) from submissions) as submissions, (select count(*) from terms) as terms, (select count(*) from users) as users, (select count(*) from verifications) as verifications"
npx cf d1 raw <database id of lms-dosen-uji> --sql "$count_sql"
```

**2. Prepare:**

```bash
read -rs MEASURE_PASSWORD && export MEASURE_PASSWORD    # the lecturer's password

node scripts/sample-class.ts \
  --origin https://lms-dosen-uji.<subdomain>.workers.dev \
  --username <username>
```

It uses the API of the app only and makes a program, a course, the term 2098 (odd) unless it exists, a Kelas, 100 invented students, the grading scheme, 12 published assessments, one of them linked to a group assignment with 20 groups, and a score for everyone. That is about 1,400 requests, one at a time.

It writes `sample-class.json`, with the ids made and the password of one student, and `remove-sample-class.sql`. It runs no SQL. When it stops halfway, it says what is still to do: **run the same command again**. Clean up only after a run that finished, because the ids of the step that broke off may be missing.

**3. Measure:**

```bash
read -rs analytics_token                                # the analytics token

CLOUDFLARE_API_TOKEN="$analytics_token" CLOUDFLARE_ACCOUNT_ID=<account id> \
  node scripts/measure-scores.ts \
  --origin https://lms-dosen-uji.<subdomain>.workers.dev \
  --worker lms-dosen-uji \
  --username <username>

unset MEASURE_PASSWORD analytics_token
```

Sending takes 15 minutes. With the waits for the windows and the analytics, a run takes at most about 47 minutes.

**4. Clean up.** Read the file first. It deletes only rows of the ids in `sample-class.json`, and the rows that hang from them, such as the score history and the student's sessions. `cf` sends the statements as one batch.

```bash
cat .scratch/sample-class/remove-sample-class.sql
npx cf d1 raw <database id of lms-dosen-uji> --sql "$(cat .scratch/sample-class/remove-sample-class.sql)"
npx cf d1 raw <database id of lms-dosen-uji> --sql "$count_sql"    # the same counts as in step 1
rm -r .scratch/sample-class                             # holds a password
```

**The lecturer's sign-ins.** The SQL removes no session of the lecturer. Both scripts sign out at the end instead, and each prints how many rows its sign-ins leave behind. A run that was killed, or a sign-out that failed, leaves one row in `sessions` per run, which expires after 7 days. Your own sign-ins between the two counts, in a browser for example, add rows to `sessions` too.

### Read the result

For each operation the script prints what it prints for [files](#read-the-result-1). It ends with `Score CPU gate:`, which is `FAIL` when one operation failed, otherwise `NO VERDICT` when one has no verdict. The exit code is 0 for `PASS` and 1 for everything else. A run that stops before sending prints why, and `NO VERDICT`.

### Results

#### 2027-01-01, test environment: all three operations passed

Measured at commit 7adefd5, on a Kelas with 100 students and 12 published assessments, every score filled in.

| Operation            | Answered   | Recorded | p50 of the recorded | p99 of the recorded | Recorded above 8 ms | Slowest recorded | Verdict |
| -------------------- | ---------- | -------- | ------------------- | ------------------- | ------------------- | ---------------- | ------- |
| Open the score table | 100 of 100 | 100      | 3.88 ms             | 6.95 ms             | 0                   | 7.26 ms          | `PASS`  |
| Save one score       | 100 of 100 | 98       | 3.15 ms             | 7.39 ms             | 0                   | 7.39 ms          | `PASS`  |
| Open own scores      | 100 of 100 | 99       | 3.15 ms             | 7.45 ms             | 0                   | 7.45 ms          | `PASS`  |

The windows were 02:35 to 02:41, 02:45 to 02:51 and 02:55 to 03:01 UTC. The CPU time of the 3 unrecorded requests is unknown. The slowest ones are within 1 ms of the threshold, so measure again after a change that adds work to these addresses, or for a Kelas much larger than 100 students.

After the cleaning, all 28 tables had the row counts from before the preparation.
