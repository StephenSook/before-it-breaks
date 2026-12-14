// Software read-back only. A phone still has to scan the real screen.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import jsQR from 'jsqr';
import QRCode from 'qrcode';
import { CHECKER_URL, type Check } from '../../packages/contracts/src/index.ts';
import { samples } from './samples.ts';

const { cases, call, keys, now } = samples();
const receipt = cases[0][1];
assert.equal(Buffer.from(receipt, 'base64url').length, 400);
const link = CHECKER_URL + receipt;
const { modules } = QRCode.create(link, { errorCorrectionLevel: 'M' });
console.log(link.length, 'characters,', modules.size, 'modules per side');

function frame(width: number, height: number, size: number) {
  // Four white modules on each side, with whole pixels for each module.
  const scale = Math.floor(size / (modules.size + 8));
  assert.ok(scale > 0);
  const left = Math.floor((width - scale * modules.size) / 2);
  const top = Math.floor((height - scale * modules.size) / 2);
  const pixels = Buffer.alloc(width * height, 255);
  for (let row = 0; row < modules.size; row++) {
    for (let col = 0; col < modules.size; col++) {
      if (!modules.get(row, col)) continue;
      for (let line = 0; line < scale; line++) {
        const start = (top + row * scale + line) * width + left + col * scale;
        pixels.fill(0, start, start + scale);
      }
    }
  }
  return pixels;
}

function scan(gray: Buffer, width: number, height: number) {
  assert.equal(gray.length, width * height);
  const pixels = new Uint8ClampedArray(gray.length * 4);
  for (let i = 0; i < gray.length; i++) {
    pixels.fill(gray[i]!, 4 * i, 4 * i + 3);
    pixels[4 * i + 3] = 255;
  }
  const decoded = jsQR(pixels, width, height, { inversionAttempts: 'dontInvert' });
  assert.equal(decoded?.data, link);
  const fragment = new URL(decoded.data).hash.slice(1);
  assert.equal(call<Check>('check', { receipt: fragment, keys, now }).word, 'SAME ANSWER');
  console.log(width + 'x' + height, 'read back the exact address and verified the signature');
}

scan(frame(1120, 714, 560), 1120, 714);
scan(frame(960, 744, 560), 960, 744);
const ffmpeg = (input: Buffer, args: string[]) => execFileSync('ffmpeg', ['-v', 'error', ...args], {
  input, maxBuffer: 4 * 1024 * 1024,
});
const film = ffmpeg(frame(1920, 1080, 700), [
  '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', '1920x1080', '-i', 'pipe:0',
  '-vf', 'loop=loop=2:size=1:start=0', '-frames:v', '3', '-c:v', 'libx264',
  '-crf', '24', '-pix_fmt', 'yuv420p', '-f', 'h264', 'pipe:1',
]);
scan(ffmpeg(film, [
  '-f', 'h264', '-i', 'pipe:0', '-vf', 'select=eq(n\\,1),format=gray',
  '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1',
]), 1920, 1080);
