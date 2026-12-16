// The browser entry also imports the canvas and SVG renderers. We draw the matrix ourselves.
declare module 'qrcode/lib/core/qrcode.js' {
  const core: Pick<typeof import('qrcode'), 'create'>;
  export default core;
}
