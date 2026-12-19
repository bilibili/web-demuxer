import { strict as assert } from 'node:assert';
import { File } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../lib/web-demuxer/post.js', import.meta.url), 'utf8');

function openFile({ headSize = null, windowSize = 8, ignoreRange = false } = {}) {
  const requests = [];
  const bytes = Uint8Array.from({ length: 19 }, (_, i) => i);
  class Request {
    open(method) { this.method = method; }
    setRequestHeader(_, range) { this.range = range; }
    getResponseHeader(name) {
      return name === 'Content-Length' ? headSize : this.contentRange;
    }
    send() {
      this.status = 200;
      if (this.method === 'HEAD') return;
      requests.push(this.range);
      if (ignoreRange) {
        this.response = bytes.buffer;
        return;
      }
      const [start, end] = this.range.slice(6).split('-').map(Number);
      this.status = 206;
      this.response = bytes.slice(start, end + 1).buffer;
      this.contentRange = `bytes ${start}-${start + this.response.byteLength - 1}/${bytes.length}`;
    }
  }

  const stream_ops = {};
  const FS = { filesystems: { WORKERFS: { stream_ops } } };
  runInNewContext(source + '\nnew WorkerFile("sample");', {
    FS, Module: { rangeRequestSize: windowSize }, XMLHttpRequest: Request, File,
  });
  const node = { size: 0, contents: { name: 'sample' } };
  function read(position, length) {
    const buffer = new Uint8Array(length + 1);
    const count = stream_ops.read({ node }, buffer, 1, length, position);
    assert.deepEqual(buffer.slice(1, count + 1), bytes.slice(position, position + length));
  }
  return { read, requests };
}

test('missing HEAD length: learn total from Content-Range and clip at EOF', () => {
  const { read, requests } = openFile();
  read(0, 4);
  read(16, 5);
  read(19, 1);
  assert.deepEqual(requests, ['bytes=0-7', 'bytes=16-18']);
});

test('cache hits, crossing a window and seeking backwards', () => {
  const { read, requests } = openFile({ headSize: '19' });
  read(0, 4);
  read(4, 4);
  read(6, 4);
  read(2, 3);
  assert.deepEqual(requests, ['bytes=0-7', 'bytes=6-13', 'bytes=2-9']);
});

test('a full 200 response supplies the size and serves subsequent reads', () => {
  const { read, requests } = openFile({ ignoreRange: true, windowSize: 0 });
  read(0, 4);
  read(12, 5);
  assert.deepEqual(requests, ['bytes=0-3']);
});
