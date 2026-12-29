# Backup and restore

> **The restore has not been tried yet.** No backup has been made on a real Cloudflare account, and no backup file has been restored. Do the [restore drill](#try-the-restore-once) on the test environment before you rely on this guide.

## What is backed up

A second, small Worker copies the D1 database to its own R2 bucket every Sunday at 02:00 WIB (Saturday 19:00 UTC). It has no web address, so nobody can start or read a backup through the internet.

The Worker has a [Cron Trigger](https://developers.cloudflare.com/workers/configuration/cron-triggers/) `0 19 * * SAT`. At that time it starts one run of the backup Workflow, which does the copy. A schedule delivered twice still makes one copy. Cloudflare numbers the days of a Cron Trigger from 1 = Sunday, so write the day by name.

| Environment | Mode       | Backup Worker, Workflow and bucket | Database id variable      |
| ----------- | ---------- | ---------------------------------- | ------------------------- |
| Test        | `uji`      | `lms-dosen-backup-uji`             | `D1_DATABASE_ID_UJI`      |
| Production  | `produksi` | `lms-dosen-backup`                 | `D1_DATABASE_ID_PRODUKSI` |

- Each copy is one SQL file, such as `d1-2027-01-02T19-00-00Z.sql`. The name holds the UTC time of the schedule, or the time the run started when it was started by hand.
- The newest 8 copies are kept. Older ones are deleted only after a new copy is stored and is not empty. A failed or empty export deletes nothing.
- Only files with that name pattern are counted or deleted.
- Only the database is copied, not files kept in R2.
- The database may not answer queries while it is exported.

A copy holds student names, student numbers and password hashes. Never put one in this repository.

## Which way to restore

| The data was good                                | Use                                  |
| ------------------------------------------------ | ------------------------------------ |
| Less than 7 days ago                             | [Time Travel](#time-travel)          |
| Longer ago, or the database itself can't be used | [A backup file](#from-a-backup-file) |

Time Travel is better when it can be used: it goes back to any minute, while a backup file is up to a week old.

## Time Travel

D1 can return to any moment of the last 7 days on the free plan. It changes the database itself, and **every write after that moment is lost**.

```bash
npx cf d1 time-travel restore <database uuid> --timestamp <ISO 8601 UTC>
```

The answer includes the bookmark of the moment before the restore. Keep it: restoring with `--bookmark <bookmark>` undoes the restore.

## From a backup file

A backup file goes into a **new, empty** database, and the app is then pointed at it.

1. Find the newest copy made before the damage:

   ```bash
   npx cf r2 objects list --bucket-name lms-dosen-backup --prefix d1-
   ```

2. Download it into a folder outside the repository:

   ```bash
   work=$(mktemp -d)
   npx cf r2 objects get <file name> --bucket-name lms-dosen-backup > "$work/backup.sql"
   ```

3. Create the empty database and copy the `uuid` from the answer:

   ```bash
   npx cf d1 create --name lms-dosen-pulih --primary-location-hint apac
   ```

4. Load the file into it. This needs `wrangler`, which is installed with the project, because `cf` cannot import large files. If it says that you are not signed in, run `npx wrangler login` first:

   ```bash
   npx wrangler d1 execute lms-dosen-pulih --remote --file "$work/backup.sql"
   ```

5. [Compare the row counts](#compare-row-counts) with the damaged database. Differences are expected here. Check that each one is explained by the damage or by work done after the copy was made.

6. Point **both** Workers at the new database. Without the second deploy, the backup keeps copying the old one.

   ```bash
   export CLOUDFLARE_ACCOUNT_ID=<account id>
   export D1_DATABASE_ID_PRODUKSI=<uuid of the new database>

   npm run build -- --mode produksi
   npx cf d1 migrations apply "$D1_DATABASE_ID_PRODUKSI" --dir drizzle
   npx cf deploy --prebuilt --mode produksi

   npm run build:backup -- --mode produksi
   npm run deploy:backup -- --mode produksi
   ```

   Then set the GitHub Actions variable `D1_DATABASE_ID_PRODUKSI` to the new uuid. Otherwise the next deploy goes back to the old database.

7. Sign in to the app and check the data. The server secret stays on the app Worker, so passwords keep working.

8. Delete the downloaded file: `rm -r "$work"`.

## Compare row counts

`scripts/compare-row-counts.ts` counts the rows of every table in two databases. It only reads.

```bash
node scripts/compare-row-counts.ts --remote --source <uuid> --restored <uuid>
```

It prints one line for each table and marks each line that differs. It ends with exit code 0 only when both databases have the same tables with the same number of rows. It compares counts, not the content of the rows.

## Try the restore once

Do this on the test environment, after [setting up](#set-up-once-for-each-environment) its backup Worker. Do not use the test app during the drill, because a sign-in adds rows.

1. Make a backup now and wait for the status `complete`:

   ```bash
   npx cf workflows instances create lms-dosen-backup-uji
   npx cf workflows instances list --workflow-name lms-dosen-backup-uji
   ```

2. Follow steps 1 to 4 of [From a backup file](#from-a-backup-file), with the bucket `lms-dosen-backup-uji` and a new database named `lms-dosen-uji-pulih`.

3. Compare. Every table must have the same number of rows:

   ```bash
   node scripts/compare-row-counts.ts --remote --source "$D1_DATABASE_ID_UJI" --restored <uuid of the new database>
   ```

4. Delete the drill database and the file:

   ```bash
   npx cf d1 delete <uuid of the new database>
   rm -r "$work"
   ```

5. Replace the warning at the top of this guide with the date of the drill and what it showed.

## Did this week's backup fail?

**Nothing sends a message when a backup fails.** Check every Monday:

```bash
npx cf r2 objects list --bucket-name lms-dosen-backup --prefix d1-
```

The list must hold a file named with the date of last Saturday and the time 19-00-00, such as `d1-2027-01-02T19-00-00Z.sql` (02:00 WIB on Sunday is 19:00 UTC on Saturday), with a `size` above 0. If it does not, this week's backup failed. A file made by hand does not count: it shows that the Workflow works, not that the schedule does.

To see why, first look at the Workflow. The free plan keeps this history for only 3 days, so do it by Tuesday. A run started by the schedule has an id such as `scheduled-2027-01-02T19-00-00-000Z`:

```bash
npx cf workflows instances list --workflow-name lms-dosen-backup
npx cf workflows instances get <instance id> --workflow-name lms-dosen-backup
```

| What you see                                   | What it means                                                          |
| ---------------------------------------------- | ---------------------------------------------------------------------- |
| No run for that Saturday                       | The schedule did not start the Workflow. See below.                    |
| `The D1 export API answered HTTP 401` or `403` | The token is wrong, expired or lacks D1 Edit. Replace it (below).      |
| `D1 reported that the export failed`           | D1 could not export. Make a backup by hand later.                      |
| `The export is not ready yet`                  | The export took longer than the Worker waits, a little over 3 minutes. |
| `The dump download failed`                     | The finished file could not be fetched. Make a backup by hand.         |
| `The dump is empty or has no Content-Length`   | The export gave no usable file. Nothing was stored or deleted.         |

**No run for that Saturday.** Look at the schedule itself: in the dashboard, open **Workers & Pages**, then `lms-dosen-backup`, **Settings**, **Trigger Events**, **View events**. It lists the last 100 times the Cron Trigger started the Worker.

- **No event.** The trigger did not fire. Check under **Trigger Events** that `0 19 * * SAT` is still there, and deploy the backup Worker again if it is not. A new or changed trigger can take 15 minutes to work.
- **A failed event.** The Worker could not start the Workflow. The reason is in the logs of the Worker, under its **Observability** tab. Make a backup by hand.

To make a backup by hand:

```bash
npx cf workflows instances create lms-dosen-backup
```

It counts as one of the 8 copies, so the oldest copy is deleted when there are already 8.

To replace the token, create a new one as below, then run this and paste the value when asked:

```bash
npx cf workers secrets update D1_EXPORT_TOKEN --worker lms-dosen-backup --type secret_text
```

## Set up, once for each environment

The commands below are for production. For the test environment, use the test names from the table above and `--mode uji`. The environment's database must exist ([deploy.md](deploy.md)). R2 may ask for a payment card when it is first switched on.

The free plan is enough. It allows 5 Cron Triggers in the whole account, and each environment with a backup Worker uses one. The test backup runs every week too.

1. Create the bucket:

   ```bash
   npx cf r2 buckets create --name lms-dosen-backup --location-hint apac
   ```

2. Create the API token in the dashboard (**Manage account, Account API tokens, Create token, Custom token**). Give it one permission, **Account, D1, Edit**, on this account only. Exporting needs Edit. Such a token can read and change every D1 database of the account, so keep it nowhere else.

3. Put the token in a temporary file. `read -rs` keeps it off the screen and out of the shell history:

   ```bash
   secrets_file=$(mktemp)
   read -rs token          # paste the value, then press Enter
   printf 'D1_EXPORT_TOKEN=%s\n' "$token" > "$secrets_file"
   unset token
   ```

4. Build and deploy for the first time:

   ```bash
   export CLOUDFLARE_ACCOUNT_ID=<account id>
   export D1_DATABASE_ID_PRODUKSI=<uuid of the database>
   npm run build:backup -- --mode produksi
   npm run deploy:backup -- --mode produksi --secrets-file "$secrets_file"
   rm "$secrets_file"
   ```

   The first deploy must be done by hand, because the Worker declares `D1_EXPORT_TOKEN` as required and `cf` refuses a first deploy without it. Later deploys keep the token.

5. Make one backup by hand and check that the file is there (see above).

## Deploys after the first

For production, `.github/workflows/deploy.yml` deploys the backup Worker in its own job, **Deploy the backup Worker**, after the app has been deployed. It needs no settings beyond those in [deploy.md](deploy.md#settings-in-github).

If the backup Worker has not been set up, or its deploy fails, the app is still deployed, that job fails and the whole run is red. An already deployed backup Worker keeps running its old code.

The test environment is deployed by hand:

```bash
npm run build:backup -- --mode uji
npm run deploy:backup -- --mode uji
```

## Not yet proven

Checked with tests in a local Workers runtime, dry runs, the help of `cf` and the Cloudflare documentation, but not against a real account:

- The restore itself, by either way.
- A complete deploy of the backup Worker, and a start by its Cron Trigger.
- That the free plan is enough in practice: 10 ms of CPU time for the schedule and for each step of the Workflow, and 50 outgoing requests per invocation.
- That a second delivery of the same schedule is recognised outside the local runtime.
- The answer of the D1 export API. The code reads the download address where the API reference and `wrangler` read it; the Workflows example in Cloudflare's documentation reads another place. Also that a retry can ask for a finished export again.
- Loading a backup file with `wrangler d1 execute`, and pointing the app at the loaded database.
- That the permissions of the GitHub Actions token are enough to deploy a Workflow, a Cron Trigger and a bucket.
- Replacing the token with `cf workers secrets update`.
