# The stable line: Outbox

Rebox (`main`) moves fast and takes new features. **Outbox** is the same app on a calmer track: it starts from a tested
Rebox release and takes in **fixes only**. Outbox 1.0.0 is Rebox 0.1.115.

## Where things live

| | Rebox (development) | Outbox (stable) |
|---|---|---|
| Branch in `reproart/rebox` | `main` | `stable` |
| Public repository | `reproart/rebox` | `reproart/outbox` (a one-way mirror of `stable`) |
| Versions and tags | `0.1.x`, tagged in rebox | `1.0.x`, tagged **in outbox** |
| Name, app id, link scheme | Rebox, `io.github.reproart.rebox`, `rebox://` | Outbox, `io.github.reproart.outbox`, `outbox://` |
| Data folder, updates | its own, from `reproart/rebox` releases | its own, from `reproart/outbox` releases |

What differs in the code is only the identity: `src/shared/brand.ts` (name, repository, link scheme), `electron-builder.yml`,
`package.json` and `release/app/package.json` (names, version), `.github/workflows/build.yml` (file and artifact names),
two scripts of `.erb/scripts`, the README and the release notes. **Everything else is the same code**, so a fix applies
to both without edits.

## Taking a fix into the stable line

A fix is made on `main` first (it is a fix there too), then copied:

```bash
git fetch origin
git switch stable                      # or: git worktree add ../stable stable
git cherry-pick -x <sha-of-the-fix>    # -x writes "(cherry picked from commit …)" into the message
```

- **Only fixes:** a regression, loss of data, a security hole, a broken build. A feature, a change of look or a
  dependency bump that no fix needs stays in `main`.
- **A conflict** is nearly always in an identity file (the name, a version). Keep the Outbox values.
- **Do not cherry-pick** a commit that only bumps the version or writes the release notes of Rebox.
- Then on `stable`: bump `version` in `release/app/package.json` and `package-lock.json` (1.0.0 → 1.0.1), write
  `.github/release-notes/v1.0.1.md` (copy the last one: say what was fixed and in which Rebox version it came), and run
  the checks before the push:

```bash
pnpm exec tsc --noEmit -p tsconfig.json && pnpm exec vitest run src
git push origin stable                 # the mirror copies it to outbox
```

## The mirror

`.github/workflows/mirror-outbox.yml` (it is in `stable`; in outbox it is a copy that does nothing) pushes the commit of
`stable` to `main` of `reproart/outbox` with the deploy key in the secret `OUTBOX_DEPLOY_KEY` (a key with write access to
outbox only).

- **No force.** If somebody commits in outbox by hand, the next mirror run fails ("fetch first") instead of overwriting
  it. Fix by removing that commit from outbox, never by forcing. Nothing is written to outbox by hand.
- **The first run only** replaces the single commit GitHub made when the repository was created (`4804265…`, `.gitattributes`).
- Tags are **not** mirrored.
- If a run fails with a key error: the deploy key was removed or changed in outbox (Settings → Deploy keys), or the
  secret was. Make a new pair (`ssh-keygen -t ed25519 -f outbox-deploy -N ""`), add the `.pub` as a deploy key *with write
  access* and the private file as the secret, then re-run the job.

## Releasing

1. After the mirror run, look at **Actions → Build** in `reproart/outbox`: the tests and the builds of that commit
   must be green.
2. In `reproart/outbox`: **Releases → Draft a new release → Choose a tag**, type `v1.0.1`, target `main`, **Publish**.
   The tag starts the build; the release job attaches the installers, `SHA256SUMS.txt` and the notes of
   `.github/release-notes/v1.0.1.md`.
3. Outbox 1.0.0 and newer check `reproart/outbox` Releases for updates (one a day).

## Not mixed up

- **Updates:** a Rebox build reads releases of `reproart/rebox`, an Outbox build those of `reproart/outbox`
  (`BRAND.repo`); versions of the two lines are never compared with each other.
- **Settings and chats** are not shared (separate data folders). To move them: *Settings → General → Backup*
  (export in one app, import in the other). Documents' folder maps (`.rebox/maps`) are read by both.
- **Pull requests and issues** go to `reproart/rebox`; outbox is a mirror.
