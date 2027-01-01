#!/usr/bin/env node
// Builds the catalogue of the icon pack "Neo minimal": an icon for every app of Lawnicons, in the style of make.py.
//
//   node packs/neo-minimal/catalog.mjs <site folder> [--preview <html file>]
//
// Lawnicons gives the app list and the outlines (Apache-2.0, see NOTICE.md); Simple Icons gives the brand colours (CC0).
// Both are pinned. This script redraws each outline as a Neo tile: bold lines, hard corners, and the palette colour
// that is nearest to the brand. An icon of make.py always wins: the phone asks here only for the other apps.
//
// Output: the folder `catalog.path` of pack.json with `<shard>.json` for each of SHARDS shards, `{"<package>": "data:image/svg+xml,…"}`. The phone finds the shard of
// an app with `catalogShard` of src/iconPack.ts, so the site never learns which app a phone has.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const SOURCES = {
  lawnicons: ['https://github.com/LawnchairLauncher/lawnicons', 'db69ffe364ee3ac2a465b26c02eaf31c999f39f8'],
  simpleIcons: ['https://github.com/simple-icons/simple-icons', 'bdb4f106a53f2468024038146b41b590200caa87'],
};
export const SHARDS = 256;

/** The palette of make.py (`COLORS`). A drawing on a dark tile is white, on every other tile it is ink. */
const COLORS = { accent: '#6C5CE7', yellow: '#FFE14D', green: '#7CFF8A', pink: '#FF9EB0', info: '#00B3FF', orange: '#FFB347', red: '#FF5277', white: '#FFFFFF', lilac: '#E4E7FF', black: '#000000' };
const DARK = new Set(['accent', 'black']);
/** For apps without a known brand colour. Not black or white, which would look like a missing colour. */
const PICKED = ['accent', 'yellow', 'green', 'pink', 'info', 'orange', 'red', 'lilac'];

/** Well-known colours that Simple Icons does not have, by drawing. */
const BRANDS = {
  linkedin: 'info', amazon_shopping: 'orange', disney_plus: 'info', microsoft_teams: 'accent', microsoft_outlook: 'info', microsoft_onedrive: 'info',
  chatgpt: 'black', slack: 'accent', bumble: 'yellow', booking: 'info', adobe_acrobat_reader: 'red', canva: 'info', shein: 'black', temu: 'orange',
  garmin_connect: 'info', hulu: 'green', amazon_prime_video: 'info', amazon_kindle: 'info', claude_by_anthropic: 'orange', wolt: 'info',
};

/** Lawnicons draws 12 px lines on 192 px. On our tile the drawing has 116 px, and a line of 10 px like make.py. */
const DRAWING = 116;
const BOLDER = 1.35;

/** The same hash as `catalogShard` in src/iconPack.ts; __tests__/iconCatalog.test.ts compares both. */
export function shardOf(packageName) {
  let hash = 0;
  for (const char of packageName) {
    hash = (hash * 31 + char.codePointAt(0)) % 65_536;
  }
  return hash % SHARDS;
}

// --- Colour ---------------------------------------------------------------------------------------------------------

const slug = text => text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');

/** The palette colour that a person would call the same as `hex`. */
export function paletteOf(hex) {
  const [r, g, b] = [0, 2, 4].map(at => parseInt(hex.slice(at, at + 2), 16) / 255);
  const [max, min] = [Math.max(r, g, b), Math.min(r, g, b)];
  const light = (max + min) / 2;
  const range = max - min;
  const saturation = range === 0 ? 0 : range / (1 - Math.abs(2 * light - 1));
  if (light < 0.13) return 'black';
  if (saturation < 0.18 || light > 0.95) return light > 0.6 ? 'white' : 'black';
  const hue = (60 * (max === r ? (g - b) / range : max === g ? 2 + (b - r) / range : 4 + (r - g) / range) + 360) % 360;
  for (const [end, name] of [[14, 'red'], [42, 'orange'], [68, 'yellow'], [170, 'green'], [222, 'info'], [285, 'accent'], [345, 'pink']]) {
    if (hue < end) return name;
  }
  return 'red';
}

// --- Outlines -------------------------------------------------------------------------------------------------------

const PAINT = ['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'stroke-dasharray', 'fill-rule'];
const SHAPES = { path: ['d'], circle: ['cx', 'cy', 'r'], ellipse: ['cx', 'cy', 'rx', 'ry'], rect: ['x', 'y', 'width', 'height', 'rx', 'ry'], g: [] };

function attributesOf(text) {
  const found = Object.fromEntries([...text.matchAll(/([\w:-]+)="([^"]*)"/g)].map(([, name, value]) => [name, value]));
  for (const rule of (found.style ?? '').split(';')) {
    const [name, value] = rule.split(':').map(part => part.trim());
    if (PAINT.includes(name)) found[name] = value;
  }
  return found;
}

/** The numbers of a path with one space between them: compact forms such as `a1 1 0 01.5.5` confuse some renderers. */
export function spacedPath(d) {
  const counts = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };
  let out = '';
  for (const [, command, rest] of d.matchAll(/([a-zA-Z])([^a-zA-Z]*(?:e[-+]?\d+[^a-zA-Z]*)*)/g)) {
    const count = counts[command.toLowerCase()];
    if (count === undefined) throw new Error(`unknown path command ${command}`);
    const numbers = [];
    let at = 0;
    while (at < rest.length) {
      const flag = command.toLowerCase() === 'a' && [3, 4].includes(numbers.length % 7);
      const match = (flag ? /^[\s,]*([01])/ : /^[\s,]*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)/).exec(rest.slice(at));
      if (match === null) {
        if (rest.slice(at).trim() === '') break;
        throw new Error(`cannot read the path at "${rest.slice(at, at + 20)}"`);
      }
      numbers.push(Number(Number(match[1]).toFixed(2)));
      at += match[0].length;
    }
    if (count === 0 ? numbers.length !== 0 : numbers.length === 0 || numbers.length % count !== 0) {
      throw new Error(`${command} has ${numbers.length} numbers`);
    }
    out += command + numbers.join(' ');
  }
  return out;
}

/** The drawing of a Lawnicons file as a Neo tile. Throws on anything that this script does not know. */
export function tile(source, colour) {
  const ink = DARK.has(colour) ? '#FFFFFF' : '#000000';
  const paint = found =>
    PAINT.flatMap(name => {
      let value = found[name];
      if (value === undefined || value === 'inherit' || (name === 'stroke-dasharray' && value === 'none')) return [];
      if (name === 'fill' || name === 'stroke') {
        if (value !== 'none' && !['#000', '#000000', 'black'].includes(value)) throw new Error(`${name} ${value}`);
        value = value === 'none' ? value : ink;
      } else if (name === 'stroke-width') {
        value = Number((parseFloat(value) * BOLDER).toFixed(2));
      } else if (name === 'stroke-linecap') {
        value = value === 'butt' ? value : 'square';
      } else if (name === 'stroke-linejoin') {
        value = 'miter';
      } else if (name === 'stroke-miterlimit') {
        return [];
      }
      return [`${name}="${value}"`];
    });
  let size = null;
  let root = '';
  let inner = '';
  for (const [, close, tag, text, empty] of source.replace(/<\?xml[^>]*>|<!--[\s\S]*?-->/g, '').matchAll(/<(\/?)([\w:]+)([^>]*?)(\/?)>/g)) {
    const found = attributesOf(text);
    if (tag === 'svg') {
      if (!close) {
        size = found.viewBox === undefined ? parseFloat(found.width) : Number(found.viewBox.split(/[\s,]+/)[2]);
        root = paint({ fill: 'black', ...found }).join(' ');
      }
    } else if (tag === 'defs' && empty) {
      continue;
    } else if (SHAPES[tag] === undefined) {
      throw new Error(`<${tag}>`);
    } else if (close) {
      inner += `</${tag}>`;
    } else {
      const shape = SHAPES[tag].flatMap(name => (found[name] === undefined ? [] : [`${name}="${name === 'd' ? spacedPath(found.d) : Number(parseFloat(found[name]).toFixed(2))}"`]));
      const moved = found.transform === undefined ? [] : [`transform="${found.transform}"`];
      inner += `<${[tag, ...shape, ...moved, ...paint(found)].join(' ')}${empty ? '/' : ''}>`;
    }
  }
  if (!(size > 0) || inner === '') throw new Error('no drawing');
  const scale = Number((DRAWING / size).toFixed(4));
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 192 192"><rect x="22" y="22" width="156" height="156" rx="16"/>' +
    `<rect x="14" y="14" width="156" height="156" rx="16" fill="${COLORS[colour]}" stroke="#000000" stroke-width="8"/>` +
    `<g ${root} stroke-miterlimit="3" transform="translate(34 34) scale(${scale})">${inner}</g></svg>`
  );
}

/** As short as an SVG address can be: only the characters that an address must not hold are escaped. */
const address = svg => `data:image/svg+xml,${svg.replaceAll('%', '%25').replaceAll('#', '%23').replaceAll('"', "'")}`;

// --- Build ----------------------------------------------------------------------------------------------------------

function checkout([url, commit], folder, paths) {
  const git = (...args) => execFileSync('git', ['-C', folder, ...args], { stdio: ['ignore', 'pipe', 'inherit'] });
  mkdirSync(folder, { recursive: true });
  git('init', '-q');
  git('sparse-checkout', 'set', '--no-cone', ...paths);
  git('fetch', '-q', '--depth', '1', '--filter=blob:none', url, commit);
  git('checkout', '-q', commit);
}

/** The app name and the drawing of each package. Of several activities, the first one counts. */
function appsOf(xml) {
  const apps = new Map();
  for (const [, text] of xml.matchAll(/<item\s([^>]*)\/>/g)) {
    const { component = '', drawable, name = '' } = attributesOf(text);
    const packageName = /^ComponentInfo\{([\w.]+)\//.exec(component)?.[1];
    if (packageName !== undefined && packageName.includes('.') && !apps.has(packageName)) {
      apps.set(packageName, { drawable, name: name.replace(/&amp;/g, '&') });
    }
  }
  return apps;
}

function main(site, preview) {
  const { catalog } = JSON.parse(readFileSync(join(dirname(process.argv[1]), 'pack.json'), 'utf8'));
  const out = join(site, catalog.path);
  const work = mkdtempSync(join(tmpdir(), 'florb-catalog-'));
  try {
    const [lawnicons, simpleIcons] = [join(work, 'lawnicons'), join(work, 'simple-icons')];
    checkout(SOURCES.lawnicons, lawnicons, ['/svgs/', '/app/assets/appfilter.xml', '/LICENSE']);
    checkout(SOURCES.simpleIcons, simpleIcons, ['/data/simple-icons.json']);
    const brands = new Map(JSON.parse(readFileSync(join(simpleIcons, 'data/simple-icons.json'), 'utf8')).map(({ title, hex }) => [slug(title), hex]));
    const apps = appsOf(readFileSync(join(lawnicons, 'app/assets/appfilter.xml'), 'utf8'));
    // One colour for a drawing, so apps that share it look the same.
    const colours = new Map(Object.entries(BRANDS));
    for (const { drawable, name } of apps.values()) {
      const hex = brands.get(slug(name)) ?? brands.get(slug(drawable));
      if (hex !== undefined && !colours.has(drawable)) colours.set(drawable, paletteOf(hex));
    }
    const branded = colours.size;
    const shards = Array.from({ length: SHARDS }, () => ({}));
    const drawn = new Map();
    for (const [packageName, { drawable }] of [...apps].sort(([a], [b]) => (a < b ? -1 : 1))) {
      if (!drawn.has(drawable)) {
        const file = join(lawnicons, 'svgs', `${drawable}.svg`);
        const colour = colours.get(drawable) ?? PICKED[createHash('sha256').update(drawable).digest()[0] % PICKED.length];
        try {
          drawn.set(drawable, existsSync(file) ? tile(readFileSync(file, 'utf8'), colour) : null);
        } catch (error) {
          throw new Error(`${drawable}.svg: ${error.message}`);
        }
      }
      if (drawn.get(drawable) !== null) shards[shardOf(packageName)][packageName] = address(drawn.get(drawable));
    }
    mkdirSync(out, { recursive: true });
    shards.forEach((icons, index) => writeFileSync(join(out, `${index}.json`), JSON.stringify(icons)));
    const sizes = readdirSync(out).map(name => readFileSync(join(out, name)).length);
    const count = shards.reduce((sum, icons) => sum + Object.keys(icons).length, 0);
    console.log(`${count} apps, ${[...drawn.values()].filter(Boolean).length} drawings (${branded} in a brand colour), ${SHARDS} shards of at most ${Math.max(...sizes)} bytes`);
    if (preview !== undefined) {
      writeFileSync(preview, `<!doctype html><meta charset=utf-8><style>body{margin:8px;background:#E4E7FF}svg{width:72px;height:72px;margin:3px}</style>${[...drawn.values()].filter(Boolean).join('')}`);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1]?.endsWith('catalog.mjs')) {
  const [site, flag, preview] = process.argv.slice(2);
  if (site === undefined) throw new Error('Usage: catalog.mjs <site folder> [--preview <html file>]');
  main(site, flag === '--preview' ? preview : undefined);
}
