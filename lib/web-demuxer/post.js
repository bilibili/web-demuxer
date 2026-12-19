let logLevel = 32; // default as AV_LOG_INFO

function sleep(duration) {
  const start = Date.now();

  while (Date.now() - start < duration) {
    // sync wait
  }
}

function retry(fn, retries = 3, delay = 500) {
  let attempt = 0;

  while (attempt < retries) {
    try {
      return fn();
    } catch (error) {
      if (logLevel >= 24) {
        console.warn(`Attempt ${attempt + 1} failed: ${error.message}`);
      }
      attempt++;
      if (attempt >= retries) {
        throw new Error(`Failed after ${retries} attempts`);
      }
      sleep(delay)
    }
  }
}

function getFileSize(url) {
  const xhr = new XMLHttpRequest();
  xhr.open('HEAD', url, false);
  xhr.send();

  if (xhr.status !== 200) {
    throw new Error(`getFileSize request failed: ${url}`);
  }

  const value = xhr.getResponseHeader('Content-Length');
  const size = value === null ? NaN : Number(value);
  return Number.isSafeInteger(size) && size >= 0 ? size : undefined;
}

function fetchArrayBuffer(url, position, length) {
  const xhr = new XMLHttpRequest();

  xhr.open('GET', url, false);
  xhr.setRequestHeader('Range', `bytes=${position}-${position + length - 1}`);
  xhr.responseType = 'arraybuffer';
  xhr.send();

  if (xhr.status !== 206 && xhr.status !== 200) {
    throw new Error(`fetchArrayBuffer request failed: ${url}`);
  }

  if (xhr.status === 200 && position !== 0) {
    throw new Error("Server ignored the Range request");
  }
  const bytes = new Uint8Array(xhr.response);
  if (xhr.status === 200) return { bytes, total: bytes.length };

  const range = xhr.getResponseHeader('Content-Range');
  const total = Number(range?.match(/\/(\d+)$/)?.[1]);
  return { bytes, total: Number.isSafeInteger(total) ? total : undefined };
}

class WorkerFile {
  constructor(source) {
    let file

    if (typeof source === 'string') {
      file = new File([], encodeURIComponent(source)); // create a placeholder file

      // rewrite WORKERFS.stream_ops.read to support read from url
      // https://github.com/emscripten-core/emscripten/blob/main/src/library_workerfs.js#L127-L133
      FS.filesystems.WORKERFS.stream_ops.read = function read(stream, buffer, offset, length, position) {
        const url = decodeURIComponent(stream.node.contents.name);

        if (!length) return 0;
        const node = stream.node;
        if (!node.rangeWindow && node.size === 0) {
          node.size = retry(() => getFileSize(url));
        }

        // HEAD may omit the size. Let the first GET establish it instead.
        const remaining = (node.size ?? Infinity) - position;
        if (remaining <= 0) return 0;
        const size = Math.min(length, remaining);
        let window = node.rangeWindow;
        if (!window || position < window.start || position + size > window.start + window.bytes.length) {
          const requestSize = Math.min(remaining, Math.max(size, Module.rangeRequestSize || 0));
          const { bytes, total } = retry(() => fetchArrayBuffer(url, position, requestSize));
          node.size = total ?? node.size;
          window = { start: position, bytes };
          node.rangeWindow = window;
        }

        const start = position - window.start;
        const bytes = window.bytes.subarray(start, start + size);
        buffer.set(bytes, offset);
        return bytes.length;
      }
    } else {
      file = source;
    }

    this.mountPoint = "/data";
    this.mountOpts = {
      files: [file],
    };
    this.filePath = this.mountPoint + "/" + file.name;
  }

  mount() {
    FS.mkdir(this.mountPoint);
    FS.mount(FS.filesystems.WORKERFS, this.mountOpts, this.mountPoint);
  }

  unmount() {
    FS.unmount(this.mountPoint);
    FS.rmdir(this.mountPoint);
  }
}

function avStreamToObject(avStream) {
  const extradata = new Uint8Array(avStream.extradata);
  const result = {
    id: avStream.id,
    index: avStream.index,
    codec_type: avStream.codec_type,
    codec_type_string: avStream.codec_type_string,
    codec_name: avStream.codec_name,
    codec_string: avStream.codec_string,
    color_primaries: avStream.color_primaries,
    color_transfer: avStream.color_transfer,
    color_space: avStream.color_space,
    color_range: avStream.color_range,
    profile: avStream.profile,
    pix_fmt: avStream.pix_fmt,
    level: avStream.level,
    width: avStream.width,
    height: avStream.height,
    channels: avStream.channels,
    sample_rate: avStream.sample_rate,
    sample_fmt: avStream.sample_fmt,
    bit_rate: avStream.bit_rate,
    extradata_size: avStream.extradata_size,
    extradata,
    r_frame_rate: avStream.r_frame_rate,
    avg_frame_rate: avStream.avg_frame_rate,
    sample_aspect_ratio: avStream.sample_aspect_ratio,
    display_aspect_ratio: avStream.display_aspect_ratio,
    start_time: avStream.start_time,
    duration: avStream.duration,
    rotation: avStream.rotation,
    flip: avStream.flip,
    nb_frames: avStream.nb_frames,
    tags: avStream.tags
  };

  avStream.delete();

  return result;
}

function avPacketToObject(avPacket) {
  const data = new Uint8Array(avPacket.data);

  const result = {
    keyframe: avPacket.keyframe,
    timestamp: avPacket.timestamp,
    duration: avPacket.duration,
    size: avPacket.size,
    data
  };

  avPacket.delete();

  return result;
}

function getAVStream(source, type = 0, streamIndex = -1) {
  const workerFile = new WorkerFile(source);

  workerFile.mount();

  try {
    const avStream = Module.get_av_stream(workerFile.filePath, type, streamIndex);

    return avStreamToObject(avStream);
  } catch(e) {
    throw new Error("get_av_stream failed: " + e.message);
  } finally {
    workerFile.unmount()
  }
}

function getAVStreams(source) {
  const workerFile = new WorkerFile(source);

  workerFile.mount();

  try {
    const avStreamList = Module.get_av_streams(workerFile.filePath);
    const result = [] 

    for (let i = 0; i < avStreamList.streams.size(); i++) {
      result.push(avStreamToObject(avStreamList.streams.get(i)));
    }

    avStreamList.streams.delete();

    return result;
  } catch(e) {
    throw new Error("get_av_streams failed: " + e.message);
  } finally {
    workerFile.unmount();
  }
}

function getMediaInfo(source) {
  const workerFile = new WorkerFile(source);

  workerFile.mount();

  try {
    const mediaInfo = Module.get_media_info(workerFile.filePath);
    const result = {
      format_name: mediaInfo.format_name,
      duration: mediaInfo.duration,
      bit_rate: mediaInfo.bit_rate,
      start_time: mediaInfo.start_time,
      nb_streams: mediaInfo.nb_streams,
      streams: []
    };

    for (let i = 0; i < mediaInfo.streams.size(); i++) {
      result.streams.push(avStreamToObject(mediaInfo.streams.get(i)));
    }

    mediaInfo.streams.delete();

    return result;
  } catch(e) {
    throw new Error("get_media_info failed: " + e.message);
  } finally {
    workerFile.unmount();
  }
}

function getAVPacket(source, time, type = 0, streamIndex = -1, seekFlag = 1) {
  const workerFile = new WorkerFile(source);

  workerFile.mount();

  try {
    const avPacket = Module.get_av_packet(workerFile.filePath, time, type, streamIndex, seekFlag);

    return avPacketToObject(avPacket);
  } catch(e) {
    throw new Error("get_av_packet failed: " + e.message);
  } finally {
    workerFile.unmount()
  }
}

function getAVPackets(source, time, seekFlag = 1) {
  const workerFile = new WorkerFile(source);

  workerFile.mount();

  try {
    const avPacketList = Module.get_av_packets(workerFile.filePath, time, seekFlag);
    const result = [];

    for (let i = 0; i < avPacketList.packets.size(); i++) {
      result.push(avPacketToObject(avPacketList.packets.get(i)));
    }

    avPacketList.packets.delete();

    return result;
  } catch(e) {
    throw new Error("get_av_packets failed: " + e.message);
  } finally {
    workerFile.unmount()
  }
}

// reads AV packets in iterative fashion
async function readAVPacket(
  msgId,
  source,
  start = 0,
  end = 0,
  type = 0,
  streamIndex = -1,
  seekFlag = 1
) {
  const workerFile = new WorkerFile(source);
  workerFile.mount();
  let reader = null;
  try {
    reader = Module.AVPacketReader.create(workerFile.filePath, start, end, type, streamIndex, seekFlag);
    if (!reader) {
      throw new Error("AVPacketReader.create failed (null reader)");
    }

    const sendPacket = genSendAVPacket(msgId);
    while (true) {
      const pkt = reader.read_next_av_packet();
      if (reader.has_error()){
        throw new Error("AVPacketReader read_next_av_packet error");
      }
      if (reader.is_finished()) {
        // end of stream or finished
        await sendPacket(0); // signal completion
        break;
      }
      const cont = await sendPacket(pkt);
      if (cont === 0) {
        // consumer asked to stop
        break;
      }
    }
  } catch (e) {
    throw new Error("readAVPacket pipeline failed: " + e.message);
  } finally {
    if (reader) {
      // explicit delete to release underlying AVFormatContext
      reader.delete();
    }
    workerFile.unmount();
  }
  return 1;
}

// ============ js methods called in c ============
// eslint-disable-next-line @typescript-eslint/no-unused-vars
function genSendAVPacket(messageId) {
  return function sendAVPacket(avPacket) {
    return new Promise((resolve) => {
        const postData = {
          type: "AVPacketStream",
          msgId: messageId,
          result: null,
        };

        if (avPacket === 0) {
          self.postMessage(postData);
          resolve(1); // finished
          return;
        }

        const result = avPacketToObject(avPacket);
        postData.result = result;
        self.postMessage(postData, [result.data.buffer]);

        const msgListener = (event) => {
          const { type, msgId } = event.data;
          if (msgId === messageId) {
            if (type === "ReadNextAVPacket") {
              self.removeEventListener("message", msgListener);
              resolve(1); // continue
            } else if (type === "StopReadAVPacket") {
              self.removeEventListener("message", msgListener);
              resolve(0); // stop
            }
          }
        };
        self.addEventListener("message", msgListener);
      });
  }
}

function setAVLogLevel(level) {
  logLevel = level;
  Module.set_av_log_level(level);
}

// ============ Module Register ============
Module.getAVStream = getAVStream;
Module.getAVStreams = getAVStreams;
Module.getMediaInfo = getMediaInfo;
Module.getAVPacket = getAVPacket;
Module.getAVPackets = getAVPackets;
Module.readAVPacket = readAVPacket;
Module.setAVLogLevel = setAVLogLevel;
