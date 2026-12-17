# Publishing and verifying a Quill release

## Prepare a release

1. Review the version in `package.json` and the public notes in [release-notes.md](release-notes.md). Use a stable three-part version such as `1.10.0`.
2. Merge the reviewed changes into `main`. Wait for checks on the intended commit to pass. Record its full 40-character SHA from GitHub.
3. Push the matching tag, such as `v1.10.0`, on that exact commit. A lightweight tag or an annotated tag pointing to the commit works. The workflow does not create or move tags.
4. Open **Actions → Publish Quill release → Run workflow** and select **main**. Only the public `chriscollins500/quill` repository can run the release jobs. A normal push, including a tag push, never triggers them.

The build runs `npm run build` and `npm test` with read-only repository access. It stages `Quill.html`, `quill-live.zip` and `SHA256SUMS`. The checksum list uses the two download filenames. A separate job signs provenance for each of the three SHA-256 digests.

Only the publishing job can write releases. It compares the staged bytes to the build digests, checks all three attestations against the workflow and commit, reads the reviewed notes at that commit and checks the remote refs again. It uses `gh release create --verify-tag` and never replaces a draft, published release or individual asset. It downloads the published assets into a fresh directory and compares them to the verified files.

## Verify a download

Use a current GitHub CLI authenticated to read public attestations. The following Bash commands also need `sha256sum`. Use an empty directory. Replace the example tag and set `expected` to the full commit SHA from the reviewed main-branch run. Obtain that SHA independently of the downloaded files.

```bash
set -euo pipefail
repo=chriscollins500/quill
tag=v1.10.0
expected=REPLACE_WITH_THE_REVIEWED_COMMIT_SHA
[[ "$expected" =~ ^[a-f0-9]{40}$ ]]
gh release download "$tag" --repo "$repo" \
  --pattern Quill.html --pattern quill-live.zip --pattern SHA256SUMS
for file in Quill.html quill-live.zip SHA256SUMS; do
  gh attestation verify "$file" --repo "$repo" \
    --signer-workflow "$repo/.github/workflows/release.yml" \
    --source-ref refs/heads/main --source-digest "$expected" \
    --deny-self-hosted-runners
done
sha256sum --check --strict SHA256SUMS
```

The attestation source ref is `refs/heads/main` because the workflow runs on the reviewed branch. The release tag identifies the same commit at publication. All three provenance checks and both file checksums must pass before use.

## Recover from an interrupted run

Check the failed step and the Releases tab first. If no release or draft exists, correct the cause and rerun on the intended commit while the tag and `main` still agree. Staged build files expire after one day. Rerun all jobs if they have expired.

A failure during upload can leave a draft. A failed download comparison or final ref check can occur after publication. Stop distribution, inspect the draft or published release and verify the downloaded bytes and commit before taking further action. A failed run never automatically rolls back a public release. Use a new version for a corrected published build.
