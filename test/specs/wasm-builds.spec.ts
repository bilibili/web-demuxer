import { expect, test } from '@playwright/test';
import path from 'node:path';

const built = process.env.TEST_DIST === '1';
const wasmDir = built ? '/dist/wasm-files/' : '/src/lib/';

for (const filename of ['web-demuxer.wasm', 'web-demuxer-mini.wasm', 'renamed.wasm']) {
  test(`read MP4 streams and packets with ${filename}`, async ({ page }) => {
    if (filename === 'renamed.wasm') {
      await page.route('**/renamed.wasm*', route => route.fulfill({
        path: path.resolve('.' + wasmDir, 'web-demuxer-mini.wasm'),
        contentType: 'application/wasm',
      }));
    }
    await page.goto('http://localhost:5173');
    await page.waitForFunction(() => !!window.demuxer);
    await page.setInputFiles('#example-get-media-info-file', path.resolve('test/samples/mp4_h264_aac.mp4'));

    const result = await page.evaluate(async ({ built, wasmDir, filename }) => {
      const moduleUrl = '/dist/web-demuxer.js';
      const WebDemuxer: typeof import('../../src').WebDemuxer = built
        ? (await import(moduleUrl)).WebDemuxer
        : window.demuxer.constructor;
      const demuxer = new WebDemuxer({
        wasmFilePath: new URL(wasmDir + filename + '?v=1', location.href).href,
        wasmVariant: filename === 'renamed.wasm' ? 'mini' : undefined,
      });
      try {
        const file = document.querySelector<HTMLInputElement>('#example-get-media-info-file')!.files![0];
        await demuxer.load(file);
        const video = await demuxer.getMediaStream('video');
        const packet = await demuxer.seekMediaPacket('audio', 1);
        return { codec: video.codec_name, bytes: packet.data.byteLength };
      } finally {
        demuxer.destroy();
      }
    }, { built, wasmDir, filename });

    expect(result.codec).toBe('h264');
    expect(result.bytes).toBeGreaterThan(0);
  });
}
