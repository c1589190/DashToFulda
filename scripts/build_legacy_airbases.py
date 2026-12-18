"""Extract the public H+0 airport list without executing the legacy JavaScript."""
import json
from legacy.old_data import OLD_FULDA, REPO_ROOT, load_affine, px_to_lonlat, read_text


def main():
    text = read_text(OLD_FULDA / '地图/airbases.js')
    rows, _ = json.JSONDecoder().raw_decode(text.split('window.AIRBASES =', 1)[1].lstrip())
    affine = load_affine()
    units = json.loads(read_text(REPO_ROOT / 'assets/legacy/manifest.json'))['units']
    sides = {u['motherId']: u['side'] for u in units}
    airports = {}
    for row in rows:
        key = row['id']
        side = {'NATO': 'blue', 'WP': 'red', 'CIV': 'civilian'}[row['side']]
        if key in airports or any(sides[user] != side for user in row['users']):
            raise ValueError(key)
        location = None
        if row['map']:
            lon, lat = px_to_lonlat(affine, row['x'], row['y'])
            location = {'lon': lon, 'lat': lat}
        airports[key] = {
            **{k: row[k] for k in ('id', 'name', 'theater', 'role', 'main', 'weight', 'users', 'status')},
            'side': side, 'location': location, 'repairHoursRemaining': row['repair'],
        }
    if len(airports) != 92 or sum(bool(a['location']) for a in airports.values()) != 72:
        raise ValueError('Unexpected H+0 airport count')
    output = REPO_ROOT / 'assets/scenario/airbases.json'
    output.write_text(json.dumps(airports, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
