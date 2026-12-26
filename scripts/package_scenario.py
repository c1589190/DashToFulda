"""Build the versioned Fulda data ZIP from a fixed set of public inputs."""
import argparse
import hashlib
import json
from pathlib import Path
import re
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / '.runtime/releases'


def read_file(name):
    path = ROOT / name
    if path.resolve() != path:
        raise ValueError(f'Unexpected release path {name}')
    data = path.read_bytes()
    if path.suffix in ('.json', '.md'):
        data = data.replace(b'\r\n', b'\n')
    if path.suffix == '.json':
        json.loads(data)
    return data


def inputs():
    paths = ['assets/scenario/' + name for name in (
        'scenario.json', 'formations.json', 'state-h0.json', 'airbases.json', 'combat-radii.json', 'command-groups.json',
        'mobilization.json', 'mob1980.json', 'south-reserve-mobilization.json', 'reforger.json', 'round-0.json', 'round-1.json', 'intelligence/opening.json',
        'intelligence/round-0.json', 'intelligence/round-4.json',
        'south-us.json', 'south-sov.json',
        'south-cs.json', 'south-frg.json', 'south-ca.json',
        'south-cs4.json', 'south-cs-reserve.json', 'south-1id.json',
        'south-air-wp.json', 'south-air-cs.json', 'south-air-nato.json',
    )]
    paths += [
        'assets/orbat/equipment-catalog.json', 'assets/legacy/manifest.json', 'assets/legacy/README.md',
        'assets/terrain/metadata.json', 'assets/terrain/fulda-elevation-i16.bin',
        'assets/terrain/fulda-slope-u16.bin', 'docs/terrain-sample.md',
        'docs/combat-radius-basis.md', 'docs/unit-completion.md', 'docs/legacy-scenario-migration.md',
        'docs/mobilization-rules.md', 'docs/formation-mobilization.md', 'docs/mobilization-research.md', 'docs/mob1980.md',
        'docs/reforger-pomcus.md', 'docs/reinforcement-history.md',
        'docs/south-us.md', 'docs/south-sov.md',
        'docs/south-cs.md', 'docs/south-frg.md', 'docs/south-ca.md',
        'docs/south-cs4.md', 'docs/south-cs-reserve.md', 'docs/south-1id.md',
        'docs/south-air.md',
    ]
    manifest = json.loads(read_file('assets/legacy/manifest.json'))
    ids = [unit['motherId'] for unit in manifest['units']]
    if len(set(ids)) != len(ids) or len(ids) != manifest['counts']['total']:
        raise ValueError('Invalid formation roster')
    for key in ids:
        if not re.fullmatch(r'[A-Za-z0-9_-]+', key):
            raise ValueError('Invalid formation ID')
        for name in ('formation.json', 'deployments.json', 'legacy-extract.json', 'review.md'):
            paths.append(f'assets/legacy/units/{key}/{name}')
    return sorted(paths)


def central_inputs(meta):
    config = json.loads(read_file('config/central.json'))
    rules = config['combatRules']
    if config['sector'] != meta or rules['version'] != 'R2' or rules['rules']['r2Campaign'].get('distanceModel') != 'range-v1':
        raise ValueError('Rebuild the central configuration with node scripts/build-central.mjs')
    paths = ['config/central.json', 'assets/scenario/counter-colors.json', 'assets/agents/manifest.json',
             'docs/combat/distance-contact.md', 'docs/operations.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md']
    paths += [f'assets/central/{name}.json' for name in ('scenario', 'dynamic-r2', 'readiness-r2', 'tactics-r2')]
    agents = json.loads(read_file('assets/agents/manifest.json'))
    for name in sorted(set(agents['public'] + agents['internal'])):
        if not re.fullmatch(r'[a-z0-9-]+', name):
            raise ValueError('Invalid agent document ID')
        paths.append(f'assets/agents/{name}.md')
    return paths


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--central', action='store_true', help='Pack the two-seat central sector with its R2 configuration')
    central = parser.parse_args().central
    campaign = 'fulda-central' if central else 'fulda-1980'
    meta = json.loads(read_file('assets/central/scenario.json' if central else 'assets/scenario/scenario.json'))
    version = meta['version']
    if meta['campaignId'] != campaign or not re.fullmatch(r'\d+\.\d+\.\d+', version):
        raise ValueError('Invalid scenario ID or version')
    OUTPUT.mkdir(parents=True, exist_ok=True)
    archive = OUTPUT / f'{campaign}-scenario-{version}.zip'
    paths = inputs()
    if central:
        paths = sorted(paths + central_inputs(meta))
    instructions = f'''# 富尔达 1980 · 中央战区（测试） v{version}

本包配套同一提交的 DashToFulda 引擎和完整战区地图。只含公开剧本输入，不含战局存档或模型配置。
在解压目录运行 `sha256sum -c SHA256SUMS`，将 `assets/`、`config/` 合并至对应版本仓库根目录。
安装 Node.js 20 或更高版本，执行 `npm ci`、`npm run build`。设置本机 `DASHTOFULDA_HOST_TOKEN` 后运行 `npm run play`。
新局从 H+0 开始；已有 `.runtime/central/game` 会续玩，另开局请指定独立存档目录。

从基础剧本抽取富尔达红蓝两席 26 支部署。作战参数为测试估值，10 km 接敌机制待编制细化后替换。
操作见 `docs/operations.md`，规则见 `docs/combat/distance-contact.md`，资料来源及许可见 `THIRD_PARTY_NOTICES.md`。
''' if central else f'''# 富尔达 1980 剧本 v{version}

本包适配 DashToFulda 的 `scenario-fulda-1980-v{version}` 标签。引擎和完整战区地图随仓库提供。
建议在该标签的干净工作副本中安装。将解压目录中的 `assets/` 合并到仓库根目录的 `assets/`。
安装 Node.js 20 或更高版本，在仓库根目录运行 `npm ci` 和 `npm run play`。
首次主持前设置 `DASHTOFULDA_HOST_TOKEN`。已有存档会续玩，新开局才会采用新版初始兵力。

{meta['notice']}

在解压目录运行 `sha256sum -c SHA256SUMS` 可核对各文件。来源与估算口径见 `docs/` 和各部队 `review.md`。
'''
    checks = []
    with ZipFile(archive, 'w') as package:
        def add(name, data):
            # ZipInfo defaults to a fixed timestamp, independent of local checkout times.
            entry = ZipInfo(name)
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            package.writestr(entry, data, compress_type=ZIP_DEFLATED, compresslevel=9)
            checks.append(f'{hashlib.sha256(data).hexdigest()}  {name}\n')

        add('INSTALL.md', instructions.encode())
        for name in paths:
            add(name, read_file(name))
        add('SHA256SUMS', ''.join(checks).encode())
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    archive.with_suffix('.zip.sha256').write_bytes(f'{digest}  {archive.name}\n'.encode())
    print(f'{archive.relative_to(ROOT)}  {len(checks)} files  {digest}')


if __name__ == '__main__':
    main()
