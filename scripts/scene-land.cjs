// Usage: node scripts/scene-land.cjs ne_110m_land.geojson
// Public-domain Natural Earth 1:110m land polygons, no borders or network requests.
// https://www.naturalearthdata.com/downloads/110m-physical-vectors/110m-land/
// Reference input https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_110m_land.geojson
// SHA-256 9e0729ee253ca7d7a5c4ae9395fb1902264c5377c52e224d13dd85010e2835d9
const fs = require('node:fs');
const path = require('node:path');
const source = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const polygons = source.features.flatMap(({ geometry }) => {
  if (geometry.type === 'MultiPolygon') return geometry.coordinates;
  if (geometry.type === 'Polygon') return [geometry.coordinates];
  throw new Error('Expected land polygons');
});

// Even spacing on the sphere. Scan each parallel and store runs of land
// dots rather than retaining the polygons or shipping a map engine.
const rows = [];
for (let lat = -89.5; lat < 90; lat++) {
  const count = Math.round(360 * Math.cos(lat * Math.PI / 180));
  const land = new Uint8Array(count);
  for (const rings of polygons) {
    const hits = [];
    for (const ring of rings) {
      for (let i = 0; i < ring.length - 1; i++) {
        const [x, y] = ring[i];
        const [tx, ty] = ring[i + 1];
        if ((y > lat) !== (ty > lat)) hits.push(x + (lat - y) * (tx - x) / (ty - y));
      }
    }
    hits.sort((a, b) => a - b);
    const first = x => Math.max(0, Math.ceil((x + 180) * count / 360 - .5));
    for (let i = 0; i < hits.length; i += 2) land.fill(1, first(hits[i]), first(hits[i + 1]));
  }
  const row = [lat, count];
  for (let i = 0; i < count; i++) {
    if (!land[i]) continue;
    const start = i;
    while (i < count && land[i]) i++;
    row.push(start, i);
  }
  if (row.length > 2) rows.push(row);
}
fs.writeFileSync(path.join(__dirname, '../src/renderer/appearance/artwork/land.json'),
  '[\n' + rows.map(row => '  ' + JSON.stringify(row)).join(',\n') + '\n]\n');
