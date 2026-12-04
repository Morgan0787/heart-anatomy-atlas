import { readFile, writeFile } from 'node:fs/promises';

const folder = new URL('./dist/', import.meta.url);
let html = await readFile(new URL('index.html', folder), 'utf8');
const scriptTag = html.match(/<script type="module"[^>]+src="([^"]+)"[^>]*><\/script>/);
const styleTag = html.match(/<link rel="stylesheet"[^>]+href="([^"]+)"[^>]*>/);
if (!scriptTag || !styleTag) throw new Error('Expected a bundled script and stylesheet');
const [script, css, model] = await Promise.all([
  readFile(new URL('.' + scriptTag[1], folder), 'utf8'),
  readFile(new URL('.' + styleTag[1], folder), 'utf8'),
  readFile(new URL('heart.glb', folder)),
]);
html = html.replace(scriptTag[0], '')
  .replace(styleTag[0], () => '<style>' + css + '</style>')
  .replace('</body>', () => '<script type="module">globalThis.embeddedHeart="data:model/gltf-binary;base64,' +
    model.toString('base64') + '";\n' + script.replace(/<\/script/gi, '<\\/script') + '</script></body>');
await writeFile(new URL('./heart-atlas.html', import.meta.url), html);
