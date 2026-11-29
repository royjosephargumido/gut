// Encodes the raw RGBA frames tools/demo.js records into a looping GIF.
// Usage: bun tools/encode-gif.mjs <frames-dir> <out.gif>
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyPalette, GIFEncoder, quantize } from 'gifenc';

const [framesDir, out] = process.argv.slice(2);
const { width, height, stride, frameMs, count } = JSON.parse(readFileSync(join(framesDir, 'frames.json'), 'utf8'));
const HOLD_LAST_MS = 2000;

// One palette for every frame keeps colors steady from frame to frame. It is
// built from a sample of frames, which covers every color the scene shows.
function packed(index) {
  const raw = readFileSync(join(framesDir, `${String(index).padStart(4, '0')}.rgba`));
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) rgba.set(raw.subarray(y * stride, y * stride + width * 4), y * width * 4);
  return rgba;
}

const sample = [0, Math.floor(count / 2), count - 1];
const sampled = new Uint8Array(width * height * 4 * sample.length);
sample.forEach((index, i) => {
  sampled.set(packed(index), i * width * height * 4);
});
const palette = quantize(sampled, 256);

const gif = GIFEncoder();
let previous = null;
let pendingDelay = 0;
let pendingIndex = null;
const flush = () => {
  if (pendingIndex !== null) gif.writeFrame(pendingIndex, width, height, { palette, delay: pendingDelay });
};
for (let i = 0; i < count; i++) {
  const index = applyPalette(packed(i), palette);
  // Identical frames merge into one longer frame, which keeps the file small.
  if (previous && Buffer.compare(Buffer.from(previous), Buffer.from(index)) === 0) {
    pendingDelay += frameMs;
    continue;
  }
  flush();
  previous = index;
  pendingIndex = index;
  pendingDelay = frameMs;
}
pendingDelay += HOLD_LAST_MS;
flush();
gif.finish();
writeFileSync(out, gif.bytes());
console.log(`gut: wrote ${out} (${(gif.bytes().length / 1024).toFixed(0)} KB)`);
