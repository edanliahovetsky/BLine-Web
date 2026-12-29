# Contributing

## Branches and releases

All work goes through `dev`:

| Branch       | Purpose                                   | Publishing                                                               |
| ------------ | ----------------------------------------- | ------------------------------------------------------------------------ |
| `dev`        | Development; every pull request goes here | Does not deploy the editor                                               |
| `main`       | Latest stable release                     | Does not deploy the editor                                               |
| `web-beta`   | Tested preview release                    | [beta.bline.run](https://beta.bline.run/) and draft prerelease downloads |
| `web-deploy` | Tested stable release                     | [bline.run](https://bline.run/) and draft release downloads              |
| `bline-2027` | Archive of earlier 2027 preview work      | Does not deploy the editor                                               |

Start each change from `dev` and open its pull request into `dev`. `main` moves
only when a tested `dev` commit becomes a stable release. Do not merge, rename or
delete `bline-2027`; bring parts of it into `dev` as small pull requests.

Pull requests into `dev` run the quick checks on Linux. They leave out the
browser, offline, BLine-Lib IO, optimizer corpus, Rust and desktop checks. Run
the full suite on any pushed branch with:

```sh
gh workflow run ci.yml --ref <branch>
```

Run it when a change touches something the quick checks leave out. Always run it
on the exact `dev` commit you plan to release, and wait for it to pass before
promoting that commit. Pushing to `web-beta` or `web-deploy` runs it again before
the draft release is prepared, but the website updates without waiting for it.

Promote an exact tested candidate to its publishing branch only when a release
is intended. A push to `web-deploy` or `web-beta` updates the corresponding
Cloudflare site. GitHub prepares draft downloads after its validation and
artifact jobs pass; publishing that draft is a separate action. Do not use a
publishing branch for routine development or documentation edits.

Cloudflare's production branch stays `web-deploy`; its preview branch is
`web-beta`, served at `beta.bline.run`. Keep the beta URL unchanged across
releases so testers retain their browser projects. Builds from `web-beta` use
the beta channel, which requires a prerelease version such as `1.1.0-beta.1`.
See the [beta release guide](docs/beta-releases.md) for build flags and preview
settings.

The retired `bline-web.pages.dev` and `web-beta.bline-web.pages.dev` addresses
still serve these branches and move visitors' browser projects to bline.run
(see [`service/README.md`](service/README.md)). Keep that handoff in both
release lines while those addresses still receive visitors.

Use a new version and tag for each changed release candidate. Preserve existing
release tags and downloads. Follow the [release model](README.md#release-model)
for validation and version metadata.

## Local checkouts

Use a separate worktree for each change you work on at the same time. For example:

```sh
git fetch origin
git worktree add --no-track -b my-change ../BLine-Web-my-change origin/dev
```

Do not use a temporary directory for work that must survive a system cleanup.

Before deleting a working branch, verify that its commits are contained in a
retained branch or preserve them in a verified local backup. Keep uncommitted
files and unpublished experiments. Prune registrations for missing worktrees;
do not remove an active checkout just to shorten the branch list. Push named
development branches explicitly so local experiments and archives stay local.
