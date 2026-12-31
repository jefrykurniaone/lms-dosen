# Lecturer account

A lecturer account is created, and recovered, by the owner of the Cloudflare account with one command. The command prints a link that works once and for 1 hour. The lecturer opens it and chooses the password, so nobody else ever sees it, and the command does not need the server secret.

## What the command does

`scripts/lecturer-link.ts` sends one batch of SQL to D1 through the `cf` CLI:

- It creates the lecturer when the username is new. `--name` is used only then.
- It signs the account out everywhere, clears a lock, and cancels every earlier link of the account.
- It stores the SHA-256 hash of a new random token, never the token. The token appears only in the printed link, after `#`, so it does not reach the server log.

The same command recovers an account whose password is forgotten: run it again with the same username and send the new link. The old password keeps working until the lecturer saves a new one.

A username that belongs to a student is refused, and nothing changes.

## Titles

The lecturer adds academic titles on the Profil page (`/profile`): one before the name (`Dr.`) and one after it (`M.Hum.`), both optional and at most 50 characters. The full name, such as `Dr. Nama Contoh, M.Hum.`, shows in the lecturer's header and in the Kelas details that students see. The name and username cannot be changed there, and the link command does not touch the titles.

## Local database

For development and for walking through the app by hand:

```bash
cp .dev.vars.example .dev.vars
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Paste the printed value after `SERVER_SECRET=` in `.dev.vars`. Then create the tables and start the app:

```bash
npx cf d1 migrations apply 00000000-0000-4000-8000-000000000000 --dir drizzle --local
npm run dev
```

In a second terminal, make the link:

```bash
node scripts/lecturer-link.ts --local --username dosen.contoh --name "Dosen Contoh" --origin http://localhost:5173
```

Open the printed link in the browser, choose a password, and sign in with the username.

`npm run dev` starts Vite through `node --env-file-if-exists=.dev.vars`, because the dev server takes its secrets from the environment and does not read `.dev.vars` itself. So:

- The file is read once, when the server starts. Stop `npm run dev` and start it again after you change `.dev.vars`.
- A `SERVER_SECRET` that is already set in the shell wins over the file.
- Without `.dev.vars` the server still starts, and every API address answers 500 `server_misconfigured` until the secret is there.
- A new secret makes the passwords and sessions in the local database invalid. Run the link command again and choose the password again.

`--local` writes to `.cloudflare/state`, which is where `npm run dev` keeps its database. Pass `--persist-to <dir>` for a database kept elsewhere; the browser tests use `.cloudflare/state-e2e`.

The app needs `http://localhost` or HTTPS. On any other plain HTTP address the browser refuses to compute the password key and drops the session cookie.

## Real database

Only the owner runs this, signed in to the Cloudflare account of the app with `cf auth login`:

```bash
node scripts/lecturer-link.ts --remote --database-id <uuid of the D1 database> \
  --username <username> --name "<full name>" --origin https://<address of the app>
```

`--remote` runs `cf d1 query` against the real database. Add `--dry-run` to print the `cf` command without running anything.

Send the link to the lecturer through a private channel. Whoever opens it first sets the password. If it expires or reaches the wrong person, run the command again: the earlier link stops working at once.

## The server secret

`SERVER_SECRET` is a Worker secret of at least 32 characters. It signs the session cookie, and every stored password hash is `HMAC-SHA256(SERVER_SECRET, key)`, where the key is computed in the browser from the password and the username.

- The API answers 500 `server_misconfigured` on every address while the secret is missing or shorter than 32 characters, and logs the reason.
- A value that starts with `insecure-test-only-` is public. It is accepted only by the builds that `npm test`, `npm run test:e2e` and `npm run test:e2e:webkit` make.
- Keep a copy outside Cloudflare. A lost or changed secret ends every session and makes every password invalid; each account then needs a new link or a reset.

## Rules the lecturer meets

- The username is not case-sensitive and ignores spaces around it. It has 3 to 30 characters: `a-z`, `0-9`, dot, underscore and hyphen.
- The password has at least 8 characters, is not a common one and is not the username.
- Five wrong passwords in a row lock the account for 15 minutes. A new link unlocks it.
- A session lasts 7 days, then the lecturer signs in again.
