/**
 * Chrome native-messaging stdio framing:
 *   [uint32 little-endian length][utf8 JSON payload]
 * on both stdin and stdout.
 */

import { EventEmitter } from 'node:events';

export class NativeMessaging extends EventEmitter {
  /**
   * @param {NodeJS.ReadStream} input
   * @param {NodeJS.WriteStream} output
   */
  constructor(input = process.stdin, output = process.stdout) {
    super();
    this.output = output;
    this._buf = Buffer.alloc(0);
    this._need = null;

    input.on('data', (chunk) => this._onData(chunk));
    input.on('end', () => this.emit('end'));
    input.on('error', (e) => this.emit('error', e));
  }

  _onData(chunk) {
    this._buf = Buffer.concat([this._buf, chunk]);
    for (;;) {
      if (this._need === null) {
        if (this._buf.length < 4) return;
        this._need = this._buf.readUInt32LE(0);
        this._buf = this._buf.subarray(4);
        // Chrome caps incoming messages at 1 MB; guard against garbage.
        if (this._need > 64 * 1024 * 1024) {
          this.emit('error', new Error('oversized native message'));
          this._need = null;
          this._buf = Buffer.alloc(0);
          return;
        }
      }
      if (this._buf.length < this._need) return;
      const payload = this._buf.subarray(0, this._need);
      this._buf = this._buf.subarray(this._need);
      this._need = null;
      try {
        this.emit('message', JSON.parse(payload.toString('utf8')));
      } catch (e) {
        this.emit('error', new Error('bad JSON from Chrome: ' + e.message));
      }
    }
  }

  /** @param {object} obj */
  send(obj) {
    const json = Buffer.from(JSON.stringify(obj), 'utf8');
    const header = Buffer.alloc(4);
    header.writeUInt32LE(json.length, 0);
    this.output.write(header);
    this.output.write(json);
  }
}
