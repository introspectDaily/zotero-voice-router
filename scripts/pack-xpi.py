#!/usr/bin/env python3
"""
Package src/ into target/zotero-voice-router.xpi using the install-safe recipe.

Why this script exists: hand-built packages kept tripping Zotero's
"may not be incompatible with this version" refusal. The facts measured on
2026-12-26 (Zotero 10.0.11):

* a manifest version with a non-numeric suffix ("1.16.0.1+xiaomi.1") is
  refused outright;
* every package *without* an `update_url` in applications.zotero was
  refused at install, while every package that kept one installed cleanly;
* the zip must carry manifest.json first at the root, no BOM, no
  backslash path separators, deflate compression — the official build's
  shape.

So: never zip by hand. Run this script. It re-adds the update_url (pointing
at this repository; the file need not exist — it only feeds update polling)
and refuses non-numeric versions.

Usage: python3 scripts/pack-xpi.py [version]
"""

import json
import os
import shutil
import sys
import tempfile
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'src')
OUT = os.path.join(ROOT, 'target', 'zotero-voice-router.xpi')
UPDATE_URL = 'https://raw.githubusercontent.com/introspectDaily/zotero-voice-router/main/update.json'

version = sys.argv[1] if len(sys.argv) > 1 else None
if version and not all(part.isdigit() for part in version.split('.')):
    sys.exit('version must be plain dot-separated numerals, e.g. 1.15.4')

stage = tempfile.mkdtemp()
pkg = os.path.join(stage, 'pkg')
shutil.copytree(SRC, pkg)
shutil.copy(os.path.join(ROOT, 'LICENSE'), os.path.join(pkg, 'LICENSE'))

mp = os.path.join(pkg, 'manifest.json')
m = json.load(open(mp, encoding='utf-8'))
if version:
    m['version'] = version
app = m.setdefault('applications', {}).setdefault('zotero', {})
app['update_url'] = UPDATE_URL
json.dump(m, open(mp, 'w', encoding='utf-8'), indent='\t', ensure_ascii=False)

os.makedirs(os.path.dirname(OUT), exist_ok=True)
with zipfile.ZipFile(OUT, 'w', zipfile.ZIP_DEFLATED) as z:
    z.write(mp, 'manifest.json')
    for root, dirs, files in os.walk(pkg):
        dirs.sort()
        files.sort()
        for name in files:
            full = os.path.join(root, name)
            arc = os.path.relpath(full, pkg).replace(os.sep, '/')
            if arc != 'manifest.json':
                z.write(full, arc)
shutil.rmtree(stage)

print(OUT, os.path.getsize(OUT), '|', m['name'], m['version'], app['id'])