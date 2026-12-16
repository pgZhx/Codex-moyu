import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { inflateSync } from 'node:zlib';

const file = name => readFile(new URL('../' + name, import.meta.url));

test('offline glass, poster and sprite sheet contain the declared pixels and scanlines', async () => {
  for (const [asset, width, height, type, channels] of [
    ['studio.png', 1488, 1071, 2, 3], ['studio-night.png', 1488, 1071, 2, 3],
    ['tide.png', 1376, 500, 2, 3], ['tide-night.png', 1376, 500, 2, 3],
    ['fish.png', 384, 288, 6, 4], ['swim.png', 3456, 2304, 3, 1],
  ]) {
    const image = await file('art/' + asset);
    assert.equal(image.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(image.readUInt32BE(16), width);
    assert.equal(image.readUInt32BE(20), height);
    assert.equal(image[24], 8);
    assert.equal(image[25], type);
    const data = [];
    let alpha = false;
    for (let i = 8; i < image.length;) {
      const size = image.readUInt32BE(i);
      const name = image.toString('ascii', i + 4, i + 8);
      if (name === 'IDAT') data.push(image.subarray(i + 8, i + 8 + size));
      if (name === 'tRNS') alpha = true;
      i += 12 + size;
      assert.ok(i <= image.length);
    }
    if (type === 3) assert.ok(alpha);
    assert.equal(inflateSync(Buffer.concat(data)).length, (width * channels + 1) * height);
  }
});

test('WebKit only animates the visible dashboard and honors the motion preference', async () => {
  const html = (await file('scripts/MacPanel.html')).toString();
  const start = html.indexOf('function syncMotion()');
  const end = html.indexOf("$('#page').addEventListener", start);
  assert.ok(start > 0 && end > start);
  const draws = [], pending = new Map();
  let now = 0, sequence = 0, focused = true;
  const reduced = { matches: true }, state = { motionEnabled: true };
  const doc = { hidden: false, hasFocus: () => focused };
  const dialog = { open: false };
  const film = { dataset: { png: 'iVBOR-test' }, hasAttribute: () => !!film.src };
  const context = { clearRect() {}, drawImage(img, x, y) { draws.push([x, y]); } };
  const nodes = {
    '#fish': { classList: { add() {}, remove() {} }, getContext: () => context },
    '.ground': { style: {} }, '#dialog': dialog,
  };
  const load = new Function('$', 'film', 'reduced', 'state', 'document', 'performance',
    'requestAnimationFrame', 'cancelAnimationFrame',
    'let raf=0,elapsed=0,started=0;\n' + html.slice(start, end) + '\nreturn syncMotion;');
  const sync = load(key => nodes[key], film, reduced, state, doc, { now: () => now },
    fn => { pending.set(++sequence, fn); return sequence; }, id => pending.delete(id));
  function advance(time) {
    now += time;
    assert.equal(pending.size, 1);
    const [[id, fn]] = pending;
    pending.delete(id);
    fn(now);
  }
  sync();
  assert.ok(!film.src);
  reduced.matches = false;
  sync();
  assert.equal(film.src, 'data:image/png;base64,iVBOR-test');
  assert.equal(pending.size, 0);
  Object.assign(film, { complete: true, naturalWidth: 3456, naturalHeight: 2304 });
  sync();
  advance(12);
  assert.equal(draws.length, 1, 'skip repeated frames on high refresh displays');
  advance(363);
  advance(2625);
  assert.deepEqual(draws, [[0, 0], [0, 288], [0, 0]]);
  for (const [target, key, value] of [[doc,'hidden',true], [dialog,'open',true],
    [state,'motionEnabled',false], [reduced,'matches',true]]) {
    target[key] = value;
    sync();
    assert.equal(pending.size, 0);
    target[key] = !value;
    sync();
    assert.equal(pending.size, 1);
  }
  focused = false;
  sync();
  assert.equal(pending.size, 0);
  focused = true;
  delete nodes['#fish'];
  sync();
  assert.equal(pending.size, 0);
});
