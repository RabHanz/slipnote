# Renaming an instance that was set up as OpenReply

Slipnote was forked from OpenReply, and an instance created before December 2026 still carries the old name in
three places the code cannot rename for you: the Postgres database and role, the hostname Meta posts webhooks to,
and the name of the deployment in your host's dashboard. Each step below is independent, and each has its undo.
A new install needs none of this: set `POSTGRES_DB=slipnote` and `POSTGRES_USER=slipnote` before the first start.

Nothing here changes a table, a row or a token.

## 0. Before anything

1. Pin the current names in the deployment environment, so no deploy between now and step 1 can change them:
   `POSTGRES_DB=openreply` and `POSTGRES_USER=openreply`.
2. Take a dump: `docker exec <postgres container> pg_dump -U openreply -Fc openreply > slipnote-before-rename.dump`.

## 1. Database and role (about one minute of downtime)

The app must be stopped, because Postgres refuses to rename a database that has connections.

```bash
docker stop <web> <worker> <cron>
docker exec -i <postgres container> psql -U openreply -d postgres <<'SQL'
ALTER DATABASE openreply RENAME TO slipnote;
SQL
```

The role is the one you are logged in as, and Postgres will not rename the current user. Create the new role, hand
everything over, and keep the old one until the app is back up:

```bash
docker exec -i <postgres container> psql -U openreply -d slipnote <<'SQL'
CREATE ROLE slipnote WITH LOGIN SUPERUSER PASSWORD :'pw';   -- run with: psql -v pw="$POSTGRES_PASSWORD"
REASSIGN OWNED BY openreply TO slipnote;
ALTER DATABASE slipnote OWNER TO slipnote;
SQL
```

Then set `POSTGRES_DB=slipnote` and `POSTGRES_USER=slipnote` in the deployment environment and redeploy. Check
`/api/health` answers 200 with `database: ok`, sign in, and open a campaign. Only then:
`docker exec <postgres container> psql -U slipnote -d slipnote -c 'DROP ROLE openreply'`.

Anything outside the app that talks to this database by name (a backup job, an operator script) has to change in the
same window.

**Undo:** stop the app, `ALTER DATABASE slipnote RENAME TO openreply`, put both variables back to `openreply`,
redeploy. If the old role was already dropped, create it again the same way. The dump from step 0 is the last resort.

## 2. The hostname Meta talks to

Meta holds two addresses for your app: the OAuth redirect URI and the webhook callback URL. Both can point at the
new hostname while the old one still answers, so there is no moment where comments are lost.

1. Make the new hostname serve the instance, and keep the old hostname serving `/api/*`.
2. Meta dashboard, your app, Instagram API setup: add `https://<new host>/api/instagram/callback` to the valid OAuth
   redirect URIs. Keep the old one for now.
3. Same page, "Configure webhooks": callback URL `https://<new host>/api/webhook`, verify token the value of
   `WEBHOOK_VERIFY_TOKEN`, then "Verify and save". Meta calls the new URL at once; if it does not answer with the
   challenge, the old URL stays in force and nothing is lost.
4. Set `NEXTAUTH_URL` and `NEXT_PUBLIC_APP_URL` to the new hostname and redeploy.
5. Check: Settings shows each account with a recent "last event from Instagram" time after you comment a keyword
   from a second account.
6. A week later, remove the old OAuth redirect URI and the old hostname's `/api/*` route.

**Undo:** put the old callback URL back in step 3 (same verify token). The old route still exists until step 6.

## 3. The deployment's name

In Dokploy this is the compose's display name; the generated app name and the container names do not change, so
this is cosmetic and takes effect on save. **Undo:** rename it back.

## Order

0, then 2 and 3 in any order, then 1 in a quiet minute. When step 1 is done on every instance you run, the defaults
in `docker-compose.dokploy.yml` can become `slipnote`.
