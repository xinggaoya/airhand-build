# sakerdesk-build

The build of [SakerDesk](https://github.com/xinggaoya/sakerdesk), not its source.

SakerDesk's source is private. This repository is public, and that is the whole
point: a public repository builds on GitHub-hosted runners for free, while a
private repository spends a small monthly pool of build minutes. On top of that,
the release artifacts have to live somewhere users can reach without a GitHub
account -- a release in a private repository is a release nobody can download,
and it cannot be used for automatic updates either.

So the source stays private, the builds happen here, and the results are
published here as GitHub Releases. Every released client checks this
repository for new versions.

## What lives here

* `.github/workflows/release.yml` -- builds and publishes a release.
* `scripts/release-notes.mjs` -- writes the release notes.
* `deploy/` -- the compose files for the relay server and the web console.

There is no source in this repository, and there never will be: the workflow
checks out the private repository with a read-only deploy key, builds it, and
publishes the resulting binaries.

## How a release works

```
private repository                    this repository
──────────────────                    ───────────────
scripts/release.sh
  ├─ bump the version, commit, tag ─▶ git push origin v<version>
  ├─ POST /dispatches ─────────────▶ release.yml
  │     {ref, version}                 ├─ checkout the private source
  │                                    ├─ build the desktop clients (Windows, macOS, Linux)
  │                                    ├─ build the mobile clients (Android, iOS)
  │                                    ├─ build the relay server (Linux x64/arm64, Windows x64)
  │                                    ├─ build and publish the Docker images
  │                                    └─ publish the release as v<version>
```

The version is cut in the private repository and built here: the dispatch
carries the tag, and the build publishes one release per version. The tag
itself is the single source of truth for the version number -- the workflow
rewrites it into the clients' manifests before building, so nothing in the
source tree has to be bumped by hand.

## Triggering it

The workflow accepts three triggers. The daily one is a `repository_dispatch`
from the machine that cut the tag:

```sh
gh api --method POST repos/xinggaoya/sakerdesk-build/dispatches \
  -f event_type=release \
  -f 'client_payload[ref]=v0.4.3' \
  -f 'client_payload[version]=0.4.3'
```

Pushing a `v*` tag to this repository works too, and `workflow_dispatch` is
there for a rerun -- with a `dry_run` input that checks the version, the
repository variables and the release notes without building anything.

## Release notes

The "what's new" section comes from the source repository's `CHANGELOG.md`
when it has a section for the version being released, and from the commits
between the previous tag and this one (grouped by Conventional Commit type)
when it does not.

The Android APK is signed with a debug key. It installs over an earlier
build that was signed with the same key; when the key changes, the system
refuses the update and the old version has to be uninstalled first.

## Deploying the relay server

The relay server is what the clients connect to: it pairs them, forwards the
signalling, and relays traffic when a direct connection cannot be made.

```sh
git clone https://github.com/xinggaoya/sakerdesk-build.git
cd sakerdesk-build/deploy
docker compose up -d
docker compose logs sakerdesk | grep fingerprint
```

The last command prints the SHA-256 fingerprint of the server's certificate.
Put that fingerprint and the server's address into the client (Settings ->
server), or compile them in with `SAKERDESK_SERVER` and `SAKERDESK_SERVER_FP`.

The relay keeps its certificate and its database in `data/` next to the
compose file. Back that directory up before upgrading.

To upgrade:

```sh
docker compose pull && docker compose up -d
```

## Deploying the web console

The web console is a controller that runs in a container and is used from a
browser -- useful on a machine that has no desktop client installed.

```sh
cd sakerdesk-build/deploy
SAKERDESK_SERVER=relay.example.com:4433 \
SAKERDESK_SERVER_FP=<fingerprint> \
docker compose -f web-docker-compose.yml up -d
```

It serves HTTP and HTTPS on one port (8080 by default) and asks for a
password in the browser; set `SAKERDESK_WEB_PASSWORD` to require one.

## Docker images

The images are in the GitHub Container Registry:

| | Image |
|---|---|
| Relay server | `ghcr.io/xinggaoya/sakerdesk-server` |
| Web console | `ghcr.io/xinggaoya/sakerdesk-web` |

Each release tags them with the version (`0.4.3`), and a stable release also
updates `0.4` and `latest`.

## Security notes

* The source is read with a **read-only deploy key** (`SAKERDESK_SOURCE_SSH_KEY`).
  It cannot write to the private repository, and it cannot reach anything else.
* The workflow logs are public. A build failure prints the offending source
  line, which is a few lines of private source in a public log. Releases are
  expected to build clean; this is the accepted cost of free runners.
* Do not accept contributions here. A pull request from a branch in this
  repository would run with the deploy key, and the key can read the private
  source.
