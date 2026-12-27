#!/usr/bin/env node
/**
 * Decides whether a push to main contains a release-please commit, inspecting
 * ONLY the subject (first line) of EVERY commit in the push.
 *
 * Called by the `check_subject` job of .github/workflows/release-please.yml:
 *   COMMITS_JSON=${{ toJSON(github.event.commits) }}
 *   HEAD_COMMIT_MESSAGE=${{ github.event.head_commit.message }}
 * Writes `release=true|false` to $GITHUB_OUTPUT.
 *
 * Two qualifying subject shapes — both produced by release-please itself:
 *   1. squash merge: `chore(main): release ...` (with a space after `release`)
 *   2. merge commit: `Merge pull request #<n> from InspectorHub/release-please--branches--main`
 *      optionally followed by release-please's own `--components--<slug>` branch
 *      suffix (exact owner and exact branch grammar, so no `-evil` suffix or
 *      foreign fork)
 *
 * Scanning all commits, not just head_commit, is required for the merge queue:
 * a batch of up to 5 PRs can land a Release PR before the final commit, leaving
 * head_commit as an unrelated merge commit and silently skipping the cut.
 */
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const MERGE_SUBJECT =
  /^Merge pull request #\d+ from InspectorHub\/release-please--branches--main(?:--components--[a-z0-9]+(?:-[a-z0-9]+)*)?$/;
const SQUASH_PREFIX = 'chore(main): release ';

export function isReleaseCommitSubject(message) {
  const subject = String(message ?? '').split(/\r?\n/, 1)[0];
  return subject.startsWith(SQUASH_PREFIX) || MERGE_SUBJECT.test(subject);
}

export function hasReleaseCommit(commits, headCommitMessage) {
  if (Array.isArray(commits) && commits.some((commit) => isReleaseCommitSubject(commit?.message))) return true;
  return isReleaseCommitSubject(headCommitMessage);
}

export function main(argv = [], env = process.env) {
  let commits = [];
  try {
    commits = JSON.parse(argv[0] ?? env.COMMITS_JSON ?? '[]');
  } catch (error) {
    throw new Error(`COMMITS_JSON is not valid JSON: ${error.message}`);
  }
  const release = hasReleaseCommit(commits, argv[1] ?? env.HEAD_COMMIT_MESSAGE ?? '');
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `release=${release}\n`);
  return release;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
