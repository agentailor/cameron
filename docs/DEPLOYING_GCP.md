# Deploying Cameron on Google Cloud

One small VM runs the production stack from [DEPLOYING.md](DEPLOYING.md), with the database in
Cloud SQL instead of a container. Everything in DEPLOYING.md still applies (settings, backups,
upgrading, hardening); this page covers what differs.

| Part               | Where                                                                                            |
| ------------------ | ------------------------------------------------------------------------------------------------ |
| App, files, traces | One Compute Engine VM, `docker compose` with `compose.cloudsql.yaml` layered over `compose.yaml` |
| Database           | Cloud SQL for PostgreSQL 17, private IP only, reached through the Cloud SQL Auth Proxy           |
| Images             | Built on your machine, pushed to Artifact Registry; the VM only pulls                            |
| Secrets            | Secret Manager, read into the environment at start (`scripts/gcp/with-secrets.sh`)               |
| Access             | No app port on the internet: an IAP tunnel to the VM                                             |

Cloud Run doesn't fit: Cameron needs exactly one copy that is always on (its scheduler and run
recovery assume one process per database), and a Cloud Run deploy briefly runs two.

## Google Cloud resources

Create these once, with the [gcloud CLI](https://cloud.google.com/sdk/docs/install). Each costs
money except the network pieces; check the current prices for your region first.

- **A VPC** with one subnet, and a firewall rule allowing TCP 22 only from IAP's range
  `35.235.240.0/20` ([IAP TCP forwarding](https://cloud.google.com/iap/docs/using-tcp-forwarding)).
  Nothing else inbound.
- **Private services access** on that VPC, so Cloud SQL gets a private IP
  ([private IP](https://cloud.google.com/sql/docs/postgres/configure-private-ip)).
- **Cloud SQL** PostgreSQL 17, private IP only, SSL required, automated backups and
  point-in-time recovery, deletion protection; a database and a user for Cameron
  ([create an instance](https://cloud.google.com/sql/docs/postgres/create-instance)). Use a
  password of letters and digits (`openssl rand -hex 24`), stored in Secret Manager only.
- **A service account for the VM** with: Cloud SQL Client, Artifact Registry Reader, Logs Writer,
  Monitoring Metric Writer, and Secret Manager Secret Accessor **on each of Cameron's secrets**,
  not the whole project.
- **An Artifact Registry** Docker repository in the same region.
- **The VM**: Debian 12, 2 GB of memory is enough to run Cameron (not to build it), Shielded VM, OS
  Login, the service account above, a daily [snapshot schedule](https://cloud.google.com/compute/docs/disks/scheduled-snapshots)
  on its disk. On it: Docker Engine and the Compose plugin
  ([install](https://docs.docker.com/engine/install/debian/)), and a swap file.

## Secrets

Create one secret per value: the database password, `S3_PROD_ACCESS_KEY_ID`,
`S3_PROD_SECRET_ACCESS_KEY`, `CAMERON_SECRET_KEY`, `CAMERON_OIDC_CLIENT_SECRET`, and your model
provider keys. Write each from a generator or a pipe, so it never shows on screen:

```bash
# Linux / macOS (bash), on your machine
openssl rand -hex 24 | gcloud secrets create cameron-s3-secret-key --data-file=-
```

Then list them in the VM's `.env` as `VARIABLE=secret-name` pairs. These are names, not values:

```bash
CAMERON_SECRETS="POSTGRES_PROD_PASSWORD=cameron-db-password S3_PROD_SECRET_ACCESS_KEY=cameron-s3-secret-key ..."
```

`scripts/gcp/with-secrets.sh <command>` reads each one with the VM's service account and runs the
command with them in its environment. No file on the VM holds a secret.

## Images

Build both targets on your machine and push them. The VM has too little memory to build Next.js.

```bash
# Any shell (bash or PowerShell), from your clone
gcloud auth configure-docker <REGION>-docker.pkg.dev
docker build --target runner -t <REGION>-docker.pkg.dev/<PROJECT>/<REPO>/cameron-web:<TAG> .
docker build --target migrate -t <REGION>-docker.pkg.dev/<PROJECT>/<REPO>/cameron-migrate:<TAG> .
docker push <REGION>-docker.pkg.dev/<PROJECT>/<REPO>/cameron-web:<TAG>
docker push <REGION>-docker.pkg.dev/<PROJECT>/<REPO>/cameron-migrate:<TAG>
```

Use the release tag or the commit for `<TAG>`, never `latest`.

## On the VM

A clone of the repository at the release you deploy. Its `.env` holds the non-secret settings:

```bash
CLOUDSQL_INSTANCE=<PROJECT>:<REGION>:<INSTANCE>
CAMERON_WEB_IMAGE=<REGION>-docker.pkg.dev/<PROJECT>/<REPO>/cameron-web:<TAG>
CAMERON_MIGRATE_IMAGE=<REGION>-docker.pkg.dev/<PROJECT>/<REPO>/cameron-migrate:<TAG>
POSTGRES_USER=<database user>
POSTGRES_PROD_DB=<database name>
S3_PROD_ACCESS_KEY_ID=<not secret on its own; or move it to CAMERON_SECRETS>
CAMERON_OIDC_ISSUER=...
CAMERON_OIDC_CLIENT_ID=...
CAMERON_OWNERS=...
CAMERON_SECRETS="..."
```

Let Docker pull from Artifact Registry (once, as the user that runs compose), then start:

```bash
# Linux (bash), on the VM
gcloud auth configure-docker <REGION>-docker.pkg.dev
scripts/gcp/with-secrets.sh docker compose -f compose.yaml -f compose.cloudsql.yaml --profile full up -d
docker compose -f compose.yaml -f compose.cloudsql.yaml --profile full ps
```

`db-prod` is now the proxy; `migrate`, `web` and the backups reach the database through it, at the
same address as before. The dev stack doesn't start on this host.

## Reaching Cameron

From your machine, tunnel the app's port through IAP, then open `http://localhost:3200`:

```bash
# Any shell (bash or PowerShell)
gcloud compute ssh <VM> --zone <ZONE> --tunnel-through-iap -- -N -L 3200:localhost:3200
```

`PROD_CAMERON_APP_URL` and the sign-in redirect stay `http://localhost:3200`. For a public URL
instead, follow "Reach it over a private network, or behind TLS" in DEPLOYING.md.

On Windows, gcloud connects with PuTTY's `plink`. The first connection asks to cache the VM's host
key; answer it once (`echo y | gcloud compute ssh <VM> ... --command=true`) before piping
anything over SSH, or the prompt takes the piped input.

## Backups

`pnpm backup` and the restore drill work unchanged, run on the VM. With an external database the
dump runs in the pinned postgres image through the proxy, as the app's own database user, and
leaves out object owners (Cloud SQL owns some objects with its own admin role). Cloud SQL's own
backups and point-in-time recovery come on top; they don't replace a drilled backup you can take
anywhere.

## Upgrading

Build and push the new images, bump the two image tags in the VM's `.env`, then:

```bash
# Linux (bash), on the VM
git pull
scripts/gcp/with-secrets.sh docker compose -f compose.yaml -f compose.cloudsql.yaml --profile full up -d
```

`migrate` backs up before applying migrations, as on any host. If the VM runs short of memory,
stop it, change its machine type, and start it again: the disk and the database are untouched
([change machine type](https://cloud.google.com/compute/docs/instances/changing-machine-type-of-stopped-instance)).
