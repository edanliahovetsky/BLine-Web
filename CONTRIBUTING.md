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

Start each change from `dev` and open its pull request into `dev`. GitHub selects
`main` by default, so choose `dev`. If you change the target later, close and
reopen the pull request to rerun the checks.

`main` moves only when a tested `dev` commit becomes a stable release. Do not
merge, rename or delete `bline-2027`; bring parts of it into `dev` as small pull
requests.

Pull requests into `dev` run quick checks on Linux: release metadata, format,
lint, types and build, unit tests, parity, and whether the app starts in Chromium.
They leave out the full browser suite and the offline, BLine-Lib IO, optimizer
corpus, Rust and desktop checks.

Run the full suite when a change touches something the quick checks leave out.
This needs write access to the repository, and the branch must include the current
`ci.yml`:

```sh
gh workflow run ci.yml --ref <branch>
```

Results appear in the Actions tab, not on the pull request.

If your pull request comes from a fork, ask a maintainer to run the suite. The
maintainer must first review the whole diff, especially anything under `.github/`,
and then push that exact commit to a branch here.

Before every release, run the full suite on `dev`. Promote only after it passes,
and only if the run's commit is the commit you are releasing. Pushing to
`web-beta` or `web-deploy` runs the suite again before the draft release is
prepared, but the website updates without waiting for it.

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
