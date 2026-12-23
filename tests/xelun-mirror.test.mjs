import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync, readFileSync, readdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import test from 'node:test';

const releasesRoot = fileURLToPath(
  new URL('../public/xelun/releases/download/', import.meta.url)
);

test('every hosted Xelun launcher has a matching SHA256 sidecar', () => {
  const tags = readdirSync(releasesRoot, {withFileTypes: true})
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  assert.ok(tags.length > 0, 'no Xelun releases are hosted under public/xelun');

  for (const tag of tags) {
    const directory = releasesRoot + tag;
    const executables = readdirSync(directory).filter((name) => name.endsWith('.exe'));
    assert.ok(executables.length > 0, 'no launcher executable in ' + tag);
    for (const executable of executables) {
      const binary = directory + '/' + executable;
      const checksumFile = binary + '.sha256';
      assert.ok(existsSync(checksumFile), 'missing checksum for ' + tag + '/' + executable);
      const digest = createHash('sha256').update(readFileSync(binary)).digest('hex');
      const recorded = readFileSync(checksumFile, 'utf8').trim().split(/\s+/, 1)[0].toLowerCase();
      assert.match(recorded, /^[a-f0-9]{64}$/);
      assert.equal(recorded, digest, 'checksum mismatch for ' + tag + '/' + executable);
    }
  }
});
