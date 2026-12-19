import { PNG } from 'pngjs';

// The four parts of the 24 by 20 stamp, centered inside a square.
export function icon(size) {
  const image = new PNG({ width: size, height: size });
  for (let row = 0; row < size; row++) {
    const y = (row + 0.5) * 40 / size - 10;
    for (let col = 0; col < size; col++) {
      const x = (col + 0.5) * 40 / size - 8;
      const cut = y < 8 ? 15 - y * 3 / 8 : 10 - (y - 12) * 3 / 8;
      const red = x >= 0 && x < 24 && y >= 0 && y < 20 && (y < 8 || y >= 12) && (x < cut || x >= cut + 4);
      image.data.set(red ? [255, 18, 7, 255] : [0, 0, 0, 255], (row * size + col) * 4);
    }
  }
  return PNG.sync.write(image);
}

// One 32-bit PNG in an ICO directory.
export function favicon() {
  const size = 32;
  const image = icon(size);
  const header = Buffer.alloc(22);
  header.writeUInt16LE(1, 2); // Icon
  header.writeUInt16LE(1, 4); // One image
  header[6] = header[7] = size;
  header.writeUInt16LE(1, 10); // Colour planes
  header.writeUInt16LE(32, 12);
  header.writeUInt32LE(image.length, 14);
  header.writeUInt32LE(header.length, 18);
  return Buffer.concat([header, image]);
}
