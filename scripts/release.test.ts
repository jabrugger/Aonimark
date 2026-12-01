import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, test } from 'node:test';

import { parse } from 'yaml';

import { offsetOf, readSource, sliceBetween } from './sourceTree.js';

describe('the sourceTree helpers', () => {
	test('a missing anchor fails loudly instead of slicing from -1', () => {
		// `'abc'.slice(-1)` is `'c'`, not `''` — which is why an unguarded
		// `slice(indexOf(...))` produces a one-character subject that no
		// `doesNotMatch` can fail against.
		assert.equal('abc'.slice('abc'.indexOf('zzz')), 'c');

		assert.throws(() => sliceBetween('abc', 'zzz', 'b'), /expected to find "zzz"/);
		assert.throws(() => sliceBetween('abc', 'a', 'zzz'), /expected to find "zzz" after "a"/);
		assert.throws(() => offsetOf('abc', 'zzz'), /expected to find "zzz"/);
		assert.throws(() => offsetOf('abcb', 'b', 4), /expected to find "b"/);

		assert.equal(sliceBetween('abcd', 'b', 'd'), 'bc');
		assert.equal(offsetOf('abcb', 'b', 2), 3);

		// `end` is searched from the end of `start`, so an earlier occurrence of
		// `end` is a failure rather than an empty subject.
		assert.throws(() => sliceBetween('xabc', 'b', 'x'), /expected to find "x" after "b"/);
	});
});

describe('release version bump', () => {
	// The stand-in cargo is a shell script.
	const posix = { skip: process.platform === 'win32' && 'needs a POSIX shell' };

	test('one command writes the version into all three files', posix, () => {
		// RELEASING.md used to name two of the three, so the third was skipped by
		// following the instructions correctly. The script runs here against a
		// copy of the three manifests, with a stand-in `cargo` that records what
		// it was asked and rewrites the lock entry the way `cargo update` does.
		const root = realpathSync(mkdtempSync(join(tmpdir(), 'aonimark-release-')));
		try {
			mkdirSync(join(root, 'src-tauri'));
			mkdirSync(join(root, 'bin'));
			writeFileSync(join(root, 'package.json'), '{\n  "name": "aonimark",\n  "version": "1.0.0"\n}\n');
			writeFileSync(
				join(root, 'src-tauri/Cargo.toml'),
				// A dependency's `version` ahead of ours, as a reordered manifest has.
				'[dependencies]\nserde = { version = "1.0.0" }\n\n[package]\nname = "Aonimark"\nversion = "1.0.0"\n',
			);
			writeFileSync(
				join(root, 'src-tauri/Cargo.lock'),
				'[[package]]\nname = "Aonimark"\nversion = "1.0.0"\n\n[[package]]\nname = "serde"\nversion = "1.0.0"\n',
			);
			const cargo = join(root, 'bin/cargo');
			writeFileSync(
				cargo,
				[
					'#!/bin/sh',
					'echo "$PWD $*" > ../cargo-call',
					'[ "$1 $2 $3" = "update -p Aonimark" ] || exit 9',
					'sed -i.bak "/^name = \\"Aonimark\\"$/{n;s/^version = .*/version = \\"$5\\"/;}" Cargo.lock',
				].join('\n'),
			);
			chmodSync(cargo, 0o755);

			const run = spawnSync(process.execPath, [resolve('scripts/release.mjs'), '2.3.4'], {
				cwd: root,
				env: { ...process.env, PATH: `${join(root, 'bin')}:${process.env.PATH}` },
				encoding: 'utf8',
			});
			assert.equal(run.status, 0, run.stderr);

			assert.equal(JSON.parse(readSource(join(root, 'package.json'))).version, '2.3.4');
			const toml = readSource(join(root, 'src-tauri/Cargo.toml'));
			assert.match(toml, /\[package\]\nname = "Aonimark"\nversion = "2.3.4"/);
			assert.match(toml, /serde = \{ version = "1.0.0" \}/, 'a dependency version is not ours');
			assert.match(readSource(join(root, 'src-tauri/Cargo.lock')), /name = "Aonimark"\nversion = "2.3.4"/);
			// The lock is cargo's format; it is handed to cargo, not rewritten.
			assert.equal(
				readSource(join(root, 'cargo-call')).trim(),
				`${join(root, 'src-tauri')} update -p Aonimark --precise 2.3.4`,
			);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
});

// The shell in the release workflow's steps, run under bash with stand-ins for
// the commands that would reach GitHub or the keychain.
describe('release workflow steps', () => {
	const posix = { skip: process.platform === 'win32' && 'spawns /bin/bash with a POSIX PATH' };
	const workflow = parse(readSource('.github/workflows/build.yml')) as {
		jobs: Record<string, { steps: { name?: string; run: string; env?: Record<string, string>; if?: string }[] }>;
	};
	const stepNames = (job: string) => workflow.jobs[job].steps.map((step) => step.name);
	function buildStep(job: string, name: string) {
		const step = workflow.jobs[job].steps.find((step) => step.name === name);
		assert.ok(step, `${job} has no step named ${name}`);
		return step;
	}

	test('a release build cannot write into a version that is already published', posix, () => {
		// The release is composed for `v<version from package.json>`, and
		// softprops/action-gh-release updates an existing release for that tag rather
		// than refusing it. So a dispatch from an unbumped master rewrites the
		// release users are downloading, and every gate after it (the draft, the
		// asset check, clicking Publish) is downstream of that write.
		const names = stepNames('create-release');
		const guardName = 'This version has not already been released';
		assert.ok(names.indexOf(guardName) >= 0 && names.indexOf(guardName) < names.indexOf('Create Release'), 'the guard runs after the release it guards has been created');
		const run = buildStep('create-release', guardName).run.replaceAll('${{ steps.get_version.outputs.version }}', '9.9.9');

		const dir = mkdtempSync(join(tmpdir(), 'aonimark-release-guard-'));
		try {
			// `gh release view` as GitHub answers it: FAKE_GH_OUT on stdout, FAKE_GH_ERR on
			// stderr, FAKE_GH_EXIT as the status. The call itself is recorded.
			writeFileSync(join(dir, 'gh'), `#!/bin/sh
echo "$*" > "${dir}/gh-call"
[ -n "$FAKE_GH_OUT" ] && printf '%s' "$FAKE_GH_OUT"
[ -n "$FAKE_GH_ERR" ] && printf '%s' "$FAKE_GH_ERR" >&2
exit "$FAKE_GH_EXIT"
`, { mode: 0o755 });
			const answers = [
				// Fails closed on both unusable answers: published, and cannot tell.
				{ name: 'published', out: '{"isDraft":false}', err: '', exit: 0, ok: false },
				{ name: 'an API error', out: '', err: 'HTTP 502: Bad Gateway', exit: 1, ok: false },
				{ name: 'an answer that is not JSON', out: '<html>', err: '', exit: 0, ok: false },
				// A draft is the recovery path, and no release is the normal one.
				{ name: 'a draft', out: '{"isDraft":true}', err: '', exit: 0, ok: true },
				{ name: 'no release', out: '', err: 'release not found', exit: 1, ok: true },
			];
			for (const answer of answers) {
				const result = spawnSync('/bin/bash', ['-c', run], {
					env: { PATH: `${dir}:/usr/bin:/bin`, GITHUB_REPOSITORY: 'aonimark-app/Aonimark', GITHUB_TOKEN: 'fixture',
						FAKE_GH_OUT: answer.out, FAKE_GH_ERR: answer.err, FAKE_GH_EXIT: String(answer.exit) },
					encoding: 'utf8',
				});
				assert.equal(result.status === 0, answer.ok, `${answer.name}: exit ${result.status}\n${result.stdout}${result.stderr}`);
				assert.equal(readSource(join(dir, 'gh-call')).trim(), 'release view v9.9.9 --repo aonimark-app/Aonimark --json isDraft');
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
