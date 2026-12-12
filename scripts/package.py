"""Build GitHub-friendly runtime files and the distributable ZIP (Python 3.10+)."""
import argparse
import hashlib
import os
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT / '.tmp'
RUNTIME = ROOT / 'runtime'
LIMIT = 24 * 1024**2
CHUNK = 10 * 1024**2

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def payload():
    node = WORK / 'portable-node' / 'node.exe'
    if digest(node) != 'f691be7921d1e32d13307f3ed4ef16958d2ea36b69586c5a51043cbd220ca825':
        raise ValueError('Unexpected node.exe. Run scripts/build-node-runtime.ps1.')
    yield 'node.exe', node
    lean = WORK / 'portable-lean' / 'lean'
    for required in ['version.txt', 'bin/ProofWorker.exe', 'lib/lean/Std.olean', 'lib/lean/Init/Prelude.olean']:
        if not (lean / required).is_file():
            raise FileNotFoundError('Run node scripts/build-lean-runtime.mjs first.')
    for path in sorted(lean.rglob('*')):
        if path.is_file():
            yield 'lean/' + path.relative_to(lean).as_posix(), path

def split_files():
    # Entry order also defines the order for reassembling large executables.
    for name, path in payload():
        large = path.stat().st_size > CHUNK
        with path.open('rb') as f:
            i = 0
            while block := f.read(CHUNK):
                i += 1
                yield (name + f'.lqpart{i:03d}' if large else name), block
            if i == 0:
                yield name, b''

def prepare_runtime():
    RUNTIME.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=WORK) as temp:
        manifest = []
        archive = None
        def finish():
            archive.close()
            assert part.stat().st_size < LIMIT
            manifest.append(digest(part) + '  ' + part.name)
            print(part.name, part.stat().st_size, flush=True)
        try:
            for name, data in split_files():
                # Reserve space for ZIP headers and the central directory.
                if archive and archive.fp.tell() + len(data) + 1_000_000 > LIMIT:
                    finish()
                    archive = None
                if not archive:
                    part = Path(temp) / f'part-{len(manifest)+1:03d}.zip'
                    archive = ZipFile(part, 'w', allowZip64=False)
                archive.writestr(ZipInfo(name), data, compress_type=ZIP_DEFLATED, compresslevel=6)
            finish()
        finally:
            if archive:
                archive.close()
        for item in Path(temp).glob('part-*.zip'):
            # TemporaryDirectory has a private ACL on Windows. A direct move
            # preserves it, leaving the artifacts unreadable to other users.
            staged = RUNTIME / (item.name + '.new')
            shutil.copyfile(item, staged)
            os.replace(staged, RUNTIME / item.name)
        licenses = {
            'NODE-LICENSE.txt': WORK / 'portable-node' / 'NODE-LICENSE.txt',
            'LEAN-LICENSE.txt': WORK / 'portable-lean/lean/LICENSE',
            'LEAN-LICENSES.txt': WORK / 'portable-lean/lean/LICENSES',
        }
        for filename, source in licenses.items():
            shutil.copyfile(source, RUNTIME / filename)
        (RUNTIME / 'manifest.txt').write_text('\n'.join(manifest) + '\n', encoding='ascii', newline='\n')

def release():
    files = [
        '开始游戏.exe', 'README.md', '学习路线.md', 'package.json', '.gitignore', '.gitattributes',
        'server.mjs', 'course.mjs', 'lean-engine.mjs', 'lean-toolchain', 'ProofWorker.lean',
        'runtime/manifest.txt', 'runtime/LEAN-LICENSE.txt', 'runtime/LEAN-LICENSES.txt', 'runtime/NODE-LICENSE.txt',
        'scripts/package.py', 'scripts/Launcher.cs', 'scripts/leanquest.ico',
        'scripts/build-launcher.ps1', 'scripts/build-node-runtime.ps1', 'scripts/build-lean-runtime.mjs',
        'tests/course.test.mjs', 'tests/engine.test.mjs', 'tests/browser.py', 'tests/desktop.py',
    ]
    files.extend(f.relative_to(ROOT).as_posix() for f in sorted((ROOT / 'public').rglob('*')) if f.is_file())
    for line in (RUNTIME / 'manifest.txt').read_text('ascii').splitlines():
        checksum, part = line.split()
        if digest(RUNTIME / part) != checksum:
            raise ValueError('Bad runtime checksum: ' + part)
        files.append('runtime/' + part)
    assert len(files) < 100
    out = WORK / 'release.zip'
    with ZipFile(out, 'w', compression=ZIP_DEFLATED) as z:
        for name in files:
            source = ROOT / name
            assert source.stat().st_size < LIMIT
            z.write(source, 'LeanQuest/' + name, ZIP_STORED if name.endswith('.zip') else ZIP_DEFLATED)
    with ZipFile(out) as z:
        assert z.testzip() is None
    os.replace(out, ROOT / 'LeanQuest.zip')
    print('LeanQuest.zip', len(files), 'files,', (ROOT / 'LeanQuest.zip').stat().st_size, 'bytes')

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--runtime', action='store_true', help='Compress the prepared runtimes')
    parser.add_argument('--release', action='store_true', help='Package the source and runtime together')
    args = parser.parse_args()
    WORK.mkdir(exist_ok=True)
    if args.runtime:
        prepare_runtime()
    if args.release:
        release()
    if not args.runtime and not args.release:
        parser.print_help()
