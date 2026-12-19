import { test, expect } from '@playwright/test';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
interface TestFile {
  path: string;
  name: string;
}

const pageUrl = 'http://localhost:5173';
const inputFileSelector = '#example-get-media-info-file';

const getTestFiles = (filePath: string): TestFile[] => {
  const samplesDir = path.join(__dirname, filePath);
  return fs.readdirSync(samplesDir, { withFileTypes: true })
    .filter(dirent => dirent.isFile())
    .map(dirent => ({
      path: path.join(samplesDir, dirent.name),
      name: dirent.name
    }));
};

test('concurrent getMediaStream calls return the requested tracks', async ({ page }) => {
  await page.goto(pageUrl);
  await page.waitForFunction(() => !!window.demuxer);
  await page.setInputFiles(inputFileSelector, path.join(__dirname, '..', 'samples', 'mp4_h264_aac.mp4'));

  const types = await page.evaluate(async (selector) => {
    const file = (document.querySelector(selector) as HTMLInputElement).files![0];
    const { demuxer } = window;
    await demuxer.load(file);
    const [video, audio] = await Promise.all([
      demuxer.getMediaStream('video'),
      demuxer.getMediaStream('audio'),
    ]);
    return [video.codec_type_string, audio.codec_type_string];
  }, inputFileSelector);

  expect(types).toEqual(['video', 'audio']);
});

for (const {path: testFilePath, name} of getTestFiles(path.join('..', 'samples'))) {
  test(`should get correct media info for ${name}`, async ({ page }) => {
    await page.goto(pageUrl);
    await page.setInputFiles(inputFileSelector, testFilePath);

    const mediaInfo = await page.evaluate(async (inputFileSelector) => {
      const file = (document.querySelector(inputFileSelector) as HTMLInputElement).files![0];
      await window.demuxer.load(file);
      return await window.demuxer.getMediaInfo();
    }, inputFileSelector);

    const mediaInfoJsonPath = path.join(__dirname, '..', 'fixtures', 'mediainfo', name.replace(/\.[^.]+$/, '.json'));
    const expectedInfo = JSON.parse(fs.readFileSync(mediaInfoJsonPath, 'utf-8'));

    expect(mediaInfo).toBeDefined();

    const normalizeMediaInfo = (info: any) => {
      const { filename, url, ...rest } = info;
      return {
        ...rest,
        streams: info.streams.map((stream: any) => {
          return {
            ...stream,
            extradata: Array.from(stream.extradata || []),
          };
        })
      };
    };

    const normalizedActual = normalizeMediaInfo(mediaInfo);
    const normalizedExpected = normalizeMediaInfo(expectedInfo);
    
    try {
      expect(normalizedActual).toEqual(normalizedExpected);
    } catch (error) {
      console.log('Actual MediaInfo:', JSON.stringify(normalizedActual, null, 2));
      console.log('Expected MediaInfo:', JSON.stringify(normalizedExpected, null, 2));
      throw error;
    }
  });

  test(`should get correct video packet for ${name}`, async ({ page }) => {
    await page.goto(pageUrl);
    await page.setInputFiles(inputFileSelector, testFilePath);

    const videoPacket = await page.evaluate(async (inputFileSelector) => {
      const file = (document.querySelector(inputFileSelector) as HTMLInputElement).files![0];
      await window.demuxer.load(file);
      return await window.demuxer.seekMediaPacket('video', 1, 4);
    }, inputFileSelector);

    expect(videoPacket).toBeDefined();
    expect(videoPacket.size).toBeGreaterThan(0);
    expect(videoPacket.data).toBeDefined();
    expect(videoPacket.data.buffer).toBeDefined();
    expect(videoPacket.timestamp).toBeGreaterThan(0);
    expect(videoPacket.duration).toBeGreaterThan(0);
  });

  test(`should get correct audio packet for ${name}`, async ({ page }) => {
    await page.goto(pageUrl);
    await page.setInputFiles(inputFileSelector, testFilePath);

    const audioPacket = await page.evaluate(async (inputFileSelector) => {
      const file = (document.querySelector(inputFileSelector) as HTMLInputElement).files![0];
      await window.demuxer.load(file);
      return await window.demuxer.seekMediaPacket('audio', 1, 4);
    }, inputFileSelector);

    expect(audioPacket).toBeDefined();
    expect(audioPacket.size).toBeGreaterThan(0);
    expect(audioPacket.data).toBeDefined();
    expect(audioPacket.data.buffer).toBeDefined();
    expect(audioPacket.data.buffer.byteLength).toBeGreaterThan(0);
    expect(audioPacket.timestamp).toBeGreaterThan(0);
  });
}

for (const {path: testFilePath, name} of getTestFiles(path.join('..', 'samples', 'orientation'))) {
  test(`should get correct rotation and flip for ${name}`, async ({ page }) => {
    await page.goto(pageUrl);
    await page.setInputFiles(inputFileSelector, testFilePath);

    const mediaInfo = await page.evaluate(async (inputFileSelector) => {
      const file = (document.querySelector(inputFileSelector) as HTMLInputElement).files![0];
      await window.demuxer.load(file);
      return await window.demuxer.getMediaInfo();
    }, inputFileSelector);

    const mediaInfoJsonPath = path.join(__dirname, '..', 'fixtures', 'mediainfo', 'orientationinfo', name.replace(/\.[^.]+$/, '.json'));
    const expectedInfo = JSON.parse(fs.readFileSync(mediaInfoJsonPath, 'utf-8'));

    expect(mediaInfo).toBeDefined();

    // Extract only rotation and flip fields from streams
    const extractOrientationFields = (info: any) => {
      return {
        streams: info.streams.map((stream: any) => ({
          id: stream.id,
          rotation: stream.rotation,
          flip: stream.flip
        }))
      };
    };

    const actualOrientation = extractOrientationFields(mediaInfo);
    const expectedOrientation = extractOrientationFields(expectedInfo);
    
    try {
      expect(actualOrientation).toEqual(expectedOrientation);
    } catch (error) {
      console.log('Actual Orientation:', JSON.stringify(actualOrientation, null, 2));
      console.log('Expected Orientation:', JSON.stringify(expectedOrientation, null, 2));
      throw error;
    }
  });
}

test('H.264 Annex B uses the SPS codec bytes and in-band configuration', async ({ page }) => {
  await page.goto(pageUrl);
  await page.waitForFunction(() => !!window.demuxer);
  await page.setInputFiles(inputFileSelector, path.join(__dirname, '..', 'fixtures', 'annex-b.avi'));
  const result = await page.evaluate(async (selector) => {
    const { demuxer } = window;
    await demuxer.load(document.querySelector<HTMLInputElement>(selector)!.files![0]);
    const config = await demuxer.getDecoderConfig('video');
    if ((await VideoDecoder.isConfigSupported(config)).supported) {
      let frames = 0;
      const decoder = new VideoDecoder({
        output(frame) { frames++; frame.close(); },
        error(error) { throw error; },
      });
      decoder.configure(config);
      decoder.decode(await demuxer.seek('video', 0));
      await decoder.flush();
      decoder.close();
      if (!frames) throw new Error('Expected an Annex B frame');
    }
    return [config.codec, config.description === undefined];
  }, inputFileSelector);
  expect(result).toEqual(['avc1.640033', true]);
});

test('a 1 MiB Range window serves repeated AVI probes within one open file', async ({ page }) => {
  const sample = 'avi_h264_aac.avi';
  const size = fs.statSync(path.join(__dirname, '..', 'samples', sample)).size;
  const ranges: string[] = [];
  page.on('request', request => {
    if (request.url().endsWith(sample) && request.method() === 'GET') {
      ranges.push(request.headers().range);
    }
  });
  await page.goto(pageUrl);
  await page.waitForFunction(() => !!window.demuxer);
  const codec = await page.evaluate(async name => {
    const WebDemuxer = window.demuxer.constructor as typeof import('../../src').WebDemuxer;
    const demuxer = new WebDemuxer({ rangeRequestSize: 1024 * 1024 });
    try {
      await demuxer.load(location.origin + '/test/samples/' + name);
      return (await demuxer.getMediaInfo()).streams[0].codec_string;
    } finally {
      demuxer.destroy();
    }
  }, sample);
  expect(codec).toBe('avc1.4d400c');
  expect(ranges).toEqual([`bytes=0-${size - 1}`]);
});
