# Publish a RendeLoom release

A release consists of a tagged source revision, a source archive, a desktop development kit and their two checksum files. The website deploys separately.

## Build the four attachments

Use a clean checkout of the revision to release. Install Node.js 24 and Python 3.10 or later. Python is used only to assemble the development kit; it is not required to run RendeLoom.

```sh
npm test
npm run release:source
python3 scripts/development-kit.py
npm run build
npm run verify:downloads
```

| Attachment | Location | Contents |
| --- | --- | --- |
| `rendeloom-VERSION.zip` | `public/downloads/` | The complete editable source |
| `SHA256SUMS-VERSION.txt` | `public/downloads/` | Checksum of that source archive |
| `rendeloom-VERSION-development.zip` | `release-artifacts/` | The same source plus local launchers, backup tools and a source file manifest |
| `rendeloom-VERSION-development.sha256.txt` | `release-artifacts/` | Checksum of the development kit |

The kit builder checks the source archive, its checksum and every source file against the checkout. It does not replace a different kit with the same filename. To compare independent builds, pass `--output` with a new directory. Use the same Python and zlib versions when comparing compressed archive bytes. GitHub's automatic “Source code” archives use their own archive format and are not the two named ZIP files above.

## Publish and verify

1. Set the package version, both website download pages, distribution history and [release notes](CHANGELOG.md) for the same version. Run the [browser checks](LOCAL_DEVELOPMENT.en.md) and confirm that the intended commit passes CI.
2. Commit the reader-facing notes as `docs/releases/VERSION.md`. Create the matching `vVERSION` tag on **that commit**, never on a newer unreleased change. The source distribution workflow verifies tag/package consistency and builds the four attachments. Its workflow artifact is not a published release.
3. In [GitHub Releases](https://github.com/W-SING-HUNG/rendeloom/releases), draft a release using the tag. Describe what changes for users, list any migrations required from the previous public release, and attach the four named files. Publish only when the files are present. See [GitHub's release guide](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository).
4. Open the release without signing in. Confirm the tag resolves to the expected commit, download both ZIPs and their checksum files, and verify them. Extract the kit into a new directory, then run `node tools/verify-source.mjs` and `node tools/workspace.mjs doctor` there.
5. For an existing hosted installation, follow its [backup, migration and recovery procedure](DEPLOYMENT.md) before rolling out. Check the public health endpoint, both language versions of the download page, and the bytes of the named source attachment through the website. Previously published downloads must continue to match their original checksums.

### Maintainer-triggered publication

A tag push builds an attachment bundle; a normal push never publishes a release. In Actions, select **Release source distribution**, **Run workflow**, choose the **version tag** (not a branch), enable **Publish a new GitHub Release**, and enter the verified SHA-256 values for the two named ZIPs. The tag must point to the current main commit; both **Verify** and **Browser accessibility and responsive layout** must have completed successfully on that exact main push.

Only this publication job has write access to releases. It checks both archives, both checksum files and the tagged release notes, creates a draft, downloads the four attachments again, then publishes. It will not overwrite an existing release. If a draft already exists after an interrupted upload, inspect its attachments in Releases before finishing or retrying. Repository policies still govern who can run workflows and publish releases. Where workflow publishing is unavailable, maintainers can use the draft-and-verify procedure above.
