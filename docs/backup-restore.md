# Backup and restore

**Only the database is backed up. Uploaded files are not** ([why](#files-are-not-backed-up)).

> **The restore from a backup file was tried once, on 2026-12-29, on the test environment.** A real backup file was put in order and loaded into a new, empty D1 database. All 11 tables had the same number of rows as the source, with 19 indexes and no broken foreign key. It did **not** show that the rows of sections, courses, programs, terms and enrollments come back, because those tables were empty: of the 1109 rows, 1104 were sign-in sessions. Time Travel and pointing the app at a restored database have not been tried. Run the [drill](#try-the-restore-once) again when those tables hold data.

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
- Only the database is copied. See [Files are not backed up](#files-are-not-backed-up).
- The database may not answer queries while it is exported.
- D1's export changes one rare kind of text: if it holds both a line break and the two characters `\n`, those two characters come back as a line break. This was seen on a local D1 database.

A copy holds student names, student numbers, password hashes and sign-in sessions. Never put one in this repository.

## Files are not backed up

Materials, assignment attachments and submissions are files in the app's own R2 bucket. Nothing copies them, on purpose: a second copy would double the use of R2, from an estimated 4.8 GB to 9.6 GB a semester, which is past the app's limit of 9 GB.

- A deleted file cannot be brought back. Time Travel and a backup file bring back only the database.
- After a restore the database and the bucket can disagree. The database can name a file that was deleted after the moment you restore to, and the bucket can hold files that the database no longer knows. [Check the files](#check-the-files-after-a-restore) after every restore.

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

As soon as the restore has finished, empty the table `sessions`. The restore brings back the sign-in sessions of that moment, so a session that was ended after it, by signing out or by a new setup link, would work again:

```bash
npx cf d1 query <database uuid> --sql "delete from sessions"
```

Everybody signs in again. Passwords are the ones of that moment: a password changed after it is the old one again. See also [setup links](#setup-links-after-a-restore).

Then [check the files](#check-the-files-after-a-restore), because Time Travel changes the database only.

## From a backup file

A backup file goes into a **new, empty** database, and the app is then pointed at it. Run the commands in the project folder.

**Put the file in order before you load it.** D1 writes the tables, each with its rows, in the order they were created, so some rows come before the table they point at. Loading such a file stops with `no such table: main.users`. `scripts/order-backup.ts` writes a new file in which every table comes after the tables it points at.

The file holds password hashes and sign-in sessions. Keep it in a private folder outside the repository, and delete the folder when you are done.

1. Find the newest copy made before the damage:

   ```bash
   npx cf r2 objects list --bucket-name lms-dosen-backup --prefix d1-
   ```

2. Download it into a folder outside the repository:

   ```bash
   work=$(mktemp -d)
   npx cf r2 objects get <file name> --bucket-name lms-dosen-backup > "$work/backup.sql"
   wc -c "$work/backup.sql"
   ```

   `mktemp -d` makes a folder that only you can open. The number that `wc` prints must equal the `size` in the list, because a file that was cut off is not always noticed later.

3. Put the file in order:

   ```bash
   node scripts/order-backup.ts "$work/backup.sql" "$work/ordered.sql"
   ```

   It works on your computer only. It writes the new file when both files hold the same tables, rows and indexes and no foreign key is broken, and it never prints a row. When it stops, it writes nothing and says why.

4. Create the empty database and copy the `uuid` from the answer:

   ```bash
   npx cf d1 create --name lms-dosen-pulih --primary-location-hint apac
   ```

5. Load the new file into it. This needs `wrangler`, which is installed with the project, because `cf` cannot import large files. If it says that you are not signed in, run `npx wrangler login` first:

   ```bash
   npx wrangler d1 execute lms-dosen-pulih --remote --file "$work/ordered.sql"
   ```

6. [Compare the row counts](#compare-row-counts) with the damaged database. Differences are expected here. Check that each one is explained by the damage or by work done after the copy was made. Compare before the next step, which changes the counts.

7. Empty the table `sessions`. A copy brings back sign-in sessions, so a session that was ended after the copy, by signing out or by a new setup link, would work again:

   ```bash
   npx wrangler d1 execute lms-dosen-pulih --remote --command "delete from sessions"
   ```

   Everybody signs in again. Passwords stay as they were in the copy: a password changed after the copy is the old one again. See also [setup links](#setup-links-after-a-restore).

8. Point **both** Workers at the new database. Without the second deploy, the backup keeps copying the old one.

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

9. Sign in to the app and check the data. The server secret stays on the app Worker, so the passwords of the copy work.

10. [Check the files](#check-the-files-after-a-restore) with the uuid of the new database, because a backup file holds no files.

11. Delete the folder with both files: `rm -r "$work"`.

## Setup links after a restore

A restore, by either way, brings back setup links as they were. A link works for 60 minutes from the moment it was made, and that end time is restored with it. So a link that was still unused at the moment you restore to, and was replaced or used later, works again until its own 60 minutes are over. After that it stays unusable.

## Compare row counts

`scripts/compare-row-counts.ts` counts the rows of every table in two databases. It only reads.

```bash
node scripts/compare-row-counts.ts --remote --source <uuid> --restored <uuid>
```

It prints one line for each table and marks each line that differs. It ends with exit code 0 only when both databases have the same tables with the same number of rows. It compares counts, not the content of the rows.

## Check the files after a restore

> **Tried on the test environment on 2026-12-30, with one file and without `--delete-orphans`.** It found nothing wrong while the file was there, and named the missing file and its material after the object was deleted. Deleting objects without a row, and a bucket with more than one page of objects, have been tested only with a stand-in for the bucket.

The script compares the files in the app's bucket with the database. Without `--delete-orphans` it only reads. Run it in the project folder, signed in to Cloudflare, with `CLOUDFLARE_ACCOUNT_ID` set:

```bash
node scripts/check-files.ts --remote --database-id <uuid> --bucket <name>
```

| Environment | `--bucket`            | `--database-id`           |
| ----------- | --------------------- | ------------------------- |
| Test        | `lms-dosen-files-uji` | `D1_DATABASE_ID_UJI`      |
| Production  | `lms-dosen-files`     | `D1_DATABASE_ID_PRODUKSI` |

Give the database that the app uses now. After a restore from a backup file, that is the new one.

| It reports                    | Meaning                                                       | What to do                                |
| ----------------------------- | ------------------------------------------------------------- | ----------------------------------------- |
| `Missing files`               | The database names a file that the bucket does not hold.      | Have the file uploaded again in the app.  |
| `Objects without a row`       | The bucket holds files that take room the app does not count. | [Delete them](#delete-the-unknown-files). |
| `Files with a different size` | The file in the bucket is damaged or is another file.         | Have the file uploaded again in the app.  |

Each missing file is listed with its id and where it is used: a material, an attachment of an assignment, or a submission. To find the title of a material (use the table `assignments` for an assignment):

```bash
npx cf d1 query <uuid> --sql "select title from materials where id = '<material id>'"
```

Rows that are `reserved`, `stored` or `deleting` may have no file. The script only counts them. It never prints a file name or a person's name.

It ends with exit code 0 only when all three findings are empty. A file uploaded while it runs can show as missing, so run it when nobody is uploading, or run it again.

### Delete the unknown files

**Delete only when you are sure that the restore stays.** These are often files uploaded after the moment you restored to. Undoing a Time Travel restore, or going back to the damaged database, makes the database name them again, and a deleted file is gone.

```bash
node scripts/check-files.ts --remote --database-id <uuid> --bucket <name> --delete-orphans
```

It prints the findings and the number of files first, then deletes them. The exit code of this run is still 1, so run the script once more without the option.

It deletes nothing when:

- `cf` fails, or gives an answer that the script cannot use;
- no file in the bucket has a row in the database, which is what a wrong database or a wrong bucket looks like. It also happens when every file really is unknown, such as after a restore to a moment before the first upload. Delete those in the dashboard.

This does not catch a database that is merely older than the one the app uses, such as the one of a [drill](#try-the-restore-once). Files uploaded since then would be deleted, so check the uuid first.

## Try the restore once

Do this on the test environment, after [setting up](#set-up-once-for-each-environment) its backup Worker. Do not use the test app during the drill, because a sign-in adds rows.

1. Make a backup now and wait for the status `complete`:

   ```bash
   npx cf workflows instances create lms-dosen-backup-uji
   npx cf workflows instances list --workflow-name lms-dosen-backup-uji
   ```

2. Follow steps 1 to 5 of [From a backup file](#from-a-backup-file), with the bucket `lms-dosen-backup-uji` and a new database named `lms-dosen-uji-pulih`.

3. Compare. Every table must have the same number of rows:

   ```bash
   node scripts/compare-row-counts.ts --remote --source "$D1_DATABASE_ID_UJI" --restored <uuid of the new database>
   ```

4. Only after the comparison, practise step 7 on the drill database:

   ```bash
   npx wrangler d1 execute lms-dosen-uji-pulih --remote --command "delete from sessions"
   ```

5. Delete the drill database and the folder:

   ```bash
   npx cf d1 delete <uuid of the new database>
   rm -r "$work"
   ```

   `cf d1 delete` asks you to confirm, and a deleted database is gone, so check the uuid first. In a shell that cannot answer the question, add `--force`.

6. Write the date of the drill and what it showed in the note at the top of this guide.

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

## What has been tried

On the test environment, on 2026-12-29:

- The free plan accepts the deploy of the backup Worker with its Cron Trigger.
- A backup started by hand finished in 5 seconds with one attempt for each step, and stored a file of 315047 bytes.
- The `workers.dev` address of the backup Worker answers 404.
- That file does not load into a local D1 database as it is.
- `scripts/order-backup.ts` put the file in order: 11 tables, 1109 rows, 19 indexes.
- `wrangler d1 execute --remote --file` loaded the ordered file into a new, empty D1 database in APAC.
- `scripts/compare-row-counts.ts --remote` found the same number of rows in all 11 tables. `pragma foreign_key_check` gave no rows, and both databases had 19 indexes and the same two migrations.
- Emptying `sessions` in the restored database removed its 1104 sessions and changed nothing else.
- `cf d1 delete` deleted the drill database.

On a local D1 database, an export of the project's tables, loaded as it is, stops with `no such table: main.users`, and loads with every row and index after `order-backup.ts`. This was repeated on 2026-12-30 with the migrations up to `0003_materials_assignments` and rows in every table: 21 tables, 38 rows and 30 indexes, the same number of rows in every table of both databases and no broken foreign key.

## Not yet proven

Checked with tests in a local Workers runtime, dry runs, the help of `cf` and the Cloudflare documentation, but not against a real account:

- Time Travel, and emptying `sessions` after it.
- Pointing the app at a restored database, and signing in to it.
- Restoring the rows of sections, courses, programs, terms and enrollments.
- A start by the Cron Trigger.
- 10 ms of CPU time for the schedule, and that the free plan's limits (10 ms of CPU time for each step, 50 outgoing requests per invocation) still hold when the database is much larger.
- That a second delivery of the same schedule is recognised outside the local runtime.
- That a retry can ask for a finished export again.
- That the permissions of the GitHub Actions token are enough to deploy a Workflow, a Cron Trigger and a bucket.
- Replacing the token with `cf workers secrets update`.
- `scripts/check-files.ts --delete-orphans` against a real bucket, and paging through more than one page of real objects.
