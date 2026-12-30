# Deploy

The app runs as one Cloudflare Worker with one D1 database, twice:

| Environment | Mode       | Worker and D1 database | Database id variable      | Deployed by                 |
| ----------- | ---------- | ---------------------- | ------------------------- | --------------------------- |
| Test        | `uji`      | `lms-dosen-uji`        | `D1_DATABASE_ID_UJI`      | The owner, by hand          |
| Production  | `produksi` | `lms-dosen`            | `D1_DATABASE_ID_PRODUKSI` | GitHub Actions, from `main` |

A second Worker, in `workers/backup`, copies each database to R2 every week. `npm run build:backup` builds it and `npm run deploy:backup` deploys that build; to deploy, give both `-- --mode uji` or `-- --mode produksi`, and set `CLOUDFLARE_ACCOUNT_ID` for the build. Setting it up and restoring are in [backup-restore.md](backup-restore.md).

The database ids come from the environment, so none is in this public repository. A build in `uji` or `produksi` stops when its variable is missing or is not a UUID. A mode that is not one of these two, and not one of the local modes, stops the build as well.

Deploying takes two commands, because `cf deploy --mode` refuses to build a SvelteKit project:

```bash
npm run build -- --mode uji
npx cf deploy --prebuilt --mode uji
```

Always give both `--prebuilt` and `--mode`. `cf deploy` alone builds the default mode, which is meant for local use: its Worker is named `lms-dosen-local` and has the placeholder database id, so it cannot reach the production Worker. `--prebuilt` with `--mode` refuses a build made for another mode.

`--dry-run` added to the second command checks a build without uploading anything.

[Version URLs](https://developers.cloudflare.com/workers/versions-and-deployments/version-urls/) are turned off (`previewUrls: false`), so an old version is not left reachable against the database. The `workers.dev` address of the Worker stays on. A deploy may warn that `workers.dev` is enabled while Preview URLs are disabled; that is the intended setting.

## Before the first deploy

- Run `npm ci` with the Node.js version in `.nvmrc`.
- Sign in with `npx cf auth login`. When the login can reach more than one account, set `CLOUDFLARE_ACCOUNT_ID`.
- The account needs a `workers.dev` subdomain (dashboard, **Workers & Pages**). Each Worker is then served at `https://<Worker name>.<subdomain>.workers.dev`.

## The server secret

Each environment needs its own `SERVER_SECRET`, a random value of at least 32 characters. What it signs, and what is lost with it, is in [lecturer-account.md](lecturer-account.md#the-server-secret). In short: without the same value, no existing password or session works again.

**Generate it** and save it in a password manager, outside Cloudflare, before you use it. Cloudflare never shows a secret again, so this is the only copy.

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

**Copy it** into a temporary file for the deploy. `read -rs` keeps the value off the screen and out of the shell history:

```bash
secrets_file=$(mktemp)
read -rs secret          # paste the value, then press Enter
printf 'SERVER_SECRET=%s\n' "$secret" > "$secrets_file"
unset secret
```

Delete the file with `rm "$secrets_file"` after the deploy. To move the app to another account, use the copy from the password manager in the same way.

**Replace it** only when it has leaked or is lost, because every password stops working:

1. Generate a new value and save it, as above.
2. Set it on the Worker. The command asks for the value, so paste it there and not on the command line:

   ```bash
   npx cf workers secrets update SERVER_SECRET --worker <Worker name> --type secret_text
   ```

3. Give the lecturer a new link with `scripts/lecturer-link.ts`. Every other account needs a reset.

## Test environment

Run these in one shell, from the repository root.

1. Create the database in Asia-Pacific. The location is chosen now and only now. Copy the `uuid` from the answer.

   ```bash
   npx cf d1 create --name lms-dosen-uji --primary-location-hint apac
   export D1_DATABASE_ID_UJI=<uuid from the answer>
   ```

2. Check the region. A location hint is a request, so expect `APAC` and stop if it differs:

   ```bash
   npx cf d1 get "$D1_DATABASE_ID_UJI" --fields running_in_region
   ```

3. Build and create the tables:

   ```bash
   npm run build -- --mode uji
   npx cf d1 migrations apply "$D1_DATABASE_ID_UJI" --dir drizzle
   ```

4. Make the secret and the secrets file (see above), then deploy for the first time:

   ```bash
   npx cf deploy --prebuilt --mode uji --secrets-file "$secrets_file"
   rm "$secrets_file"
   ```

   The secret must travel with this first deploy. The Worker declares `SERVER_SECRET` as required, `cf` refuses a first deploy without it ("This Worker does not exist yet, so secrets cannot be set in advance"), and `cf workers secrets update` works only on a Worker that exists. Later deploys keep the secret, with no file.

5. Check the Worker and its database. The answer is `{"status":"ok"}`:

   ```bash
   curl https://lms-dosen-uji.<subdomain>.workers.dev/api/health
   ```

6. Create the lecturer account, open the printed link and choose a password:

   ```bash
   node scripts/lecturer-link.ts --remote --database-id "$D1_DATABASE_ID_UJI" \
     --username <username> --name "<full name>" \
     --origin https://lms-dosen-uji.<subdomain>.workers.dev
   ```

7. Sign in from a phone and from a laptop.
8. Measure the CPU time: [cpu-gate.md](cpu-gate.md).

A later deploy of the test environment is step 3 followed by `npx cf deploy --prebuilt --mode uji`.

## Production

### The first deploy is by hand

The workflow sends no secret, so its first run would apply the migrations and then fail at the deploy. Do this once **before** `main` first receives `.github/workflows/deploy.yml`:

```bash
npx cf d1 create --name lms-dosen --primary-location-hint apac
export D1_DATABASE_ID_PRODUKSI=<uuid from the answer>
npm run build -- --mode produksi
npx cf d1 migrations apply "$D1_DATABASE_ID_PRODUKSI" --dir drizzle
npx cf deploy --prebuilt --mode produksi --secrets-file "$secrets_file"
rm "$secrets_file"
```

Make the secrets file first, as above, with a new secret and not the one of the test environment. Then check `/api/health` and the region, and create the lecturer account, as in the test environment.

### Settings in GitHub

Under **Settings, Secrets and variables, Actions**:

| Kind     | Name                      | Value                                             |
| -------- | ------------------------- | ------------------------------------------------- |
| Variable | `D1_DATABASE_ID_PRODUKSI` | The `uuid` of the production database             |
| Secret   | `CLOUDFLARE_API_TOKEN`    | A token that can write Workers Scripts, D1 and R2 |
| Secret   | `CLOUDFLARE_ACCOUNT_ID`   | The account id                                    |

A variable is not masked, so the database id appears in the logs of the workflow. An id gives no access without a token.

### What the workflow does

`.github/workflows/deploy.yml` starts when the `CI` workflow has succeeded for a push to `main`. It checks out the commit that CI checked, builds mode `produksi`, applies the new migrations and deploys. A failed check in `CI`, such as a red quality gate or a new advisory from `npm audit`, therefore also stops the deploy. It stops before changing anything when the variable is missing or the build fails, and it does not deploy when a migration fails. One deploy runs at a time and is never cancelled.

After the app is deployed, a second job, **Deploy the backup Worker**, builds and deploys the backup Worker. When that job fails, the app stays deployed and the run is red. Its first deploy is by hand, as in [backup-restore.md](backup-restore.md#set-up-once-for-each-environment).

Running the `CI` workflow of an older commit of `main` again also deploys that older commit.

## Roll back

**Code.** List the versions, then send all traffic to an earlier one:

```bash
npx cf workers versions list --worker lms-dosen
npx cf workers deployments create --worker lms-dosen --strategy percentage \
  --versions '[{"version_id":"<version id>","percentage":100}]'
```

- A rollback does not change D1. The earlier code must work with the tables as they are now.
- The next push to `main` deploys `main` again, so revert the change there as well.
- Cloudflare blocks a rollback across a changed secret. Forcing it with `--bypass-deployment-checks` can bring the old secret back and break every password set since.

**Data.** D1 can return to an earlier moment of the last 7 days. Every later write is lost:

```bash
npx cf d1 time-travel restore <database uuid> --timestamp <ISO 8601 UTC>
```

## Not yet proven

Checked against the help and the code of `cf`, and with dry runs, but not yet against a real account:

- Replacing a secret with `cf workers secrets update`, and that the new value is live at once.
- That the permissions of the workflow token are enough for the migrations and the deploy.
- A run of the workflow. GitHub starts it only once the file is on `main`.
- The rollback and restore commands.
