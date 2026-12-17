#!/usr/bin/env python3
"""Build local trial ZIPs from verified Node archives and an existing Vite dist."""
import argparse
import csv
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import tarfile
from datetime import datetime, timezone
import zipfile

ROOT = Path(__file__).resolve().parent.parent
VERSION = '24.22.2'
PLATFORMS = {'macOS': [('darwin-arm64', 'tar.gz'), ('darwin-x64', 'tar.gz')], 'Windows': [('win-arm64', 'zip'), ('win-x64', 'zip')]}

def digest(data):
    return hashlib.sha256(data).hexdigest()

def add(z, path, data, executable=False):
    info = zipfile.ZipInfo(path)
    info.create_system = 3
    info.external_attr = ((0o100755 if executable else 0o100644) << 16)
    info.compress_type = zipfile.ZIP_DEFLATED
    z.writestr(info, data)

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--runtime-dir', type=Path, default=ROOT / 'work/portable-20261104/downloads')
    parser.add_argument('--output', type=Path, default=ROOT / 'releases')
    args = parser.parse_args()
    checksums = {}
    for line in (args.runtime_dir / 'SHASUMS256.txt').read_text().splitlines():
        parts = line.split()
        if len(parts) >= 2:
            checksums[parts[1].lstrip('*')] = parts[0]
    archive_data = {}
    for pairs in PLATFORMS.values():
        for arch, extension in pairs:
            name = f'node-v{VERSION}-{arch}.{extension}'
            data = (args.runtime_dir / name).read_bytes()
            if checksums.get(name) != digest(data):
                raise SystemExit(f'SHA256 mismatch or missing official checksum: {name}')
            prefix = f'node-v{VERSION}-{arch}/'
            if extension == 'zip':
                with zipfile.ZipFile(io.BytesIO(data)) as source:
                    archive_data[arch] = (source.read(prefix + 'node.exe'), source.read(prefix + 'LICENSE'))
            else:
                with tarfile.open(fileobj=io.BytesIO(data), mode='r:gz') as source:
                    archive_data[arch] = (source.extractfile(prefix + 'bin/node').read(), source.extractfile(prefix + 'LICENSE').read())
    dist = ROOT / 'dist'
    files = sorted(p for p in dist.rglob('*') if p.is_file())
    if not (dist / 'index.html').is_file():
        raise SystemExit('Missing dist/index.html; run npm run build first.')
    h = hashlib.sha256()
    for path in files:
        h.update(path.relative_to(dist).as_posix().encode()); h.update(b'\0'); h.update(path.read_bytes()); h.update(b'\0')
    commit = subprocess.check_output(['git', 'rev-parse', '--short=12', 'HEAD'], cwd=ROOT, text=True).strip()
    release = {'appId':'tk-title-inspector', 'buildId':f'{commit}-{h.hexdigest()}', 'version':'0.2.0-local', 'runtimeVersion':VERSION, 'builtAt':datetime.now(timezone.utc).isoformat()}
    template = io.StringIO(newline='')
    writer = csv.writer(template, lineterminator='\r\n')
    writer.writerow(['title_original','market','language','category','brand_status','brand_name','product_type','features','facts_source','facts_complete'])
    writer.writerow(['Example Indoor Cycling Bike with LCD Display','US','en','fitness','branded','Example','Indoor Cycling Bike','LCD Display','请替换为真实资料来源','false'])
    licenses=[]
    for package in sorted((ROOT / 'node_modules').rglob('package.json')):
        try:
            metadata=json.loads(package.read_text())
            name=metadata.get('name'); version=metadata.get('version')
            if not name or not version: continue
            candidates=[p for p in package.parent.iterdir() if p.is_file() and p.name.lower().startswith(('license','licence','copying'))]
            for item in candidates:
                licenses.append((f"licenses/npm/{name.replace('/', '__')}/{version}/{item.name}",item.read_bytes()))
        except (OSError, ValueError):
            continue
    args.output.mkdir(parents=True, exist_ok=True)
    outputs=[]
    for platform, pairs in PLATFORMS.items():
        output=args.output / f'TK-title-inspector-v0.2.0-{platform}.zip'
        with zipfile.ZipFile(output,'w') as z:
            add(z,'release.json',json.dumps(release,ensure_ascii=False,indent=2).encode())
            add(z,'server/server.mjs',(ROOT/'packaging/server/server.mjs').read_bytes())
            add(z,'使用说明.txt',(ROOT/'packaging/使用说明.txt').read_bytes())
            add(z,'标题导入模板.csv',b'\xef\xbb\xbf'+template.getvalue().encode())
            launcher='启动标题检查.command' if platform=='macOS' else 'Start-Windows.cmd'
            launcher_data = (ROOT/'packaging'/launcher).read_bytes()
            if platform == 'Windows':
                launcher_data = launcher_data.replace(b'\r\n', b'\n').replace(b'\r', b'\n').replace(b'\n', b'\r\n')
            add(z,launcher,launcher_data,platform=='macOS')
            for path in files: add(z,'app/'+path.relative_to(dist).as_posix(),path.read_bytes())
            for arch,_ in pairs:
                node,license_data=archive_data[arch]
                add(z,f'runtime/{arch}/'+('node.exe' if arch.startswith('win-') else 'node'),node,not arch.startswith('win-'))
                add(z,f'licenses/node/{arch}/LICENSE',license_data)
            for path,data in licenses: add(z,path,data)
        outputs.append(output)
        print(f'{output}: {digest(output.read_bytes())}')
    (args.output/'SHA256SUMS').write_text(''.join(f'{digest(path.read_bytes())}  {path.name}\n' for path in outputs))

if __name__ == '__main__':
    main()
