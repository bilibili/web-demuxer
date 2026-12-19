import { expect, test } from '@playwright/test';
import path from 'node:path';
import { existsSync } from 'node:fs';

const built = process.env.TEST_DIST === '1';
const wasmDir = built ? '/dist/wasm-files/' : '/src/lib/';

for (const format of built ? ['esm', 'umd'] : ['source']) {
  for (const filename of ['web-demuxer.wasm', 'web-demuxer-mini.wasm', 'renamed.wasm']) {
    test(`${format}: read MP4 streams and packets with ${filename}`, async ({ page }) => {
      const asset = filename === 'renamed.wasm' ? 'web-demuxer-mini.wasm' : filename;
      const wasmPath = path.resolve('.' + wasmDir, asset);
      test.skip(!built && !existsSync(wasmPath), 'WASM variant not built locally');
      if (filename === 'renamed.wasm') {
        await page.route('**/renamed.wasm*', route => route.fulfill({
          path: wasmPath,
          contentType: 'application/wasm',
        }));
      }
      await page.goto('http://localhost:5173');
      await page.waitForFunction(() => !!window.demuxer);
      await page.setInputFiles('#example-get-media-info-file', path.resolve('test/samples/mp4_h264_aac.mp4'));

      if (format === 'umd') {
        await page.addScriptTag({ path: 'dist/web-demuxer.umd.cjs' });
      }
      const result = await page.evaluate(async ({ format, wasmDir, filename }) => {
        const moduleUrl = '/dist/web-demuxer.js';
        type Library = typeof import('../../src');
        let WebDemuxer = window.demuxer.constructor as Library['WebDemuxer'];
        if (format === 'esm') WebDemuxer = (await import(moduleUrl)).WebDemuxer;
        if (format === 'umd') {
          WebDemuxer = window['web-demuxer'].WebDemuxer;
        }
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
      }, { format, wasmDir, filename });

      expect(result.codec).toBe('h264');
      expect(result.bytes).toBeGreaterThan(0);
    });
  }
}
