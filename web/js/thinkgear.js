/*
 * ThinkGear (NeuroSky MindWave Mobile 2) support for the browser.
 *
 * The headset streams the ThinkGear binary protocol over a Bluetooth
 * serial port at 57600 baud. Chrome / Edge on desktop can open that port
 * with the Web Serial API, so no ThinkGear Connector or Python is needed.
 *
 * Packet format:  0xAA 0xAA <length> <payload...> <checksum>
 *   checksum = (~sum(payload)) & 0xFF
 * Payload rows:   [0x55 ...extended] <code> [<vlength> if code >= 0x80] <value...>
 */
(function (global) {
  'use strict';

  const BANDS = ['delta', 'theta', 'lowAlpha', 'highAlpha', 'lowBeta', 'highBeta', 'lowGamma', 'highGamma'];
  const SPP_UUID = '00001101-0000-1000-8000-00805f9b34fb';
  const BAUD = 57600;

  /* ---------------- Parser ---------------- */
  class ThinkGearParser {
    constructor(onPacket) {
      this.onPacket = onPacket;
      this.state = 0;
      this.goodPackets = 0;
      this.badPackets = 0;
    }

    push(bytes) {
      for (let i = 0; i < bytes.length; i++) this._byte(bytes[i]);
    }

    _byte(b) {
      switch (this.state) {
        case 0: // wait for first sync
          if (b === 0xaa) this.state = 1;
          break;
        case 1: // second sync
          this.state = b === 0xaa ? 2 : 0;
          break;
        case 2: // length
          if (b === 0xaa) break; // extra sync byte, keep waiting
          if (b > 169) { this.state = 0; break; }
          this.len = b;
          this.payload = new Uint8Array(b);
          this.idx = 0;
          this.state = b === 0 ? 4 : 3;
          break;
        case 3: // payload
          this.payload[this.idx++] = b;
          if (this.idx === this.len) this.state = 4;
          break;
        case 4: { // checksum
          let sum = 0;
          for (let i = 0; i < this.payload.length; i++) sum += this.payload[i];
          if (((~sum) & 0xff) === b) {
            this.goodPackets++;
            const pkt = ThinkGearParser.parsePayload(this.payload);
            if (pkt) this.onPacket(pkt);
          } else {
            this.badPackets++;
          }
          this.state = 0;
          break;
        }
      }
    }

    static parsePayload(p) {
      const out = {};
      let i = 0;
      while (i < p.length) {
        let extended = 0;
        while (i < p.length && p[i] === 0x55) { extended++; i++; }
        if (i >= p.length) break;
        const code = p[i++];
        let vlen = 1;
        if (code >= 0x80) {
          if (i >= p.length) break;
          vlen = p[i++];
        }
        if (i + vlen > p.length) break; // truncated row
        const v = p.subarray(i, i + vlen);
        i += vlen;
        if (extended) continue; // no extended codes defined for this headset

        switch (code) {
          case 0x02: out.poorSignal = v[0]; break;   // 0 = good, 200 = not on head
          case 0x04: out.attention = v[0]; break;    // eSense 0-100
          case 0x05: out.meditation = v[0]; break;   // eSense 0-100
          case 0x16: out.blinkStrength = v[0]; break;
          case 0x80: { // raw wave, signed 16-bit big endian
            let r = (v[0] << 8) | v[1];
            if (r >= 32768) r -= 65536;
            out.raw = r;
            break;
          }
          case 0x83: { // ASIC_EEG_POWER: 8 x 3-byte unsigned big endian
            if (vlen < 24) break;
            const power = {};
            BANDS.forEach((name, k) => {
              const o = k * 3;
              power[name] = (v[o] << 16) | (v[o + 1] << 8) | v[o + 2];
            });
            out.eegPower = power;
            break;
          }
          default: break;
        }
      }
      return Object.keys(out).length ? out : null;
    }
  }

  /* ------------- Blink detector -------------
   * ThinkGear Connector computes blinkStrength on the PC from the raw
   * wave; the headset itself does not send it. This is a simple
   * approximation: a blink is a large, short deflection of the raw signal.
   */
  class BlinkDetector {
    constructor(onBlink, threshold = 400) {
      this.onBlink = onBlink;
      this.threshold = threshold;
      this.baseline = 0;
      this.inBlink = false;
      this.peak = 0;
      this.samples = 0;
      this.lastBlinkAt = -Infinity;
      this.n = 0;
    }
    push(raw) {
      this.n++;
      // slow baseline to remove DC drift (~1 s time constant at 512 Hz)
      this.baseline += (raw - this.baseline) / 512;
      const x = Math.abs(raw - this.baseline);
      if (!this.inBlink) {
        if (x > this.threshold && this.n - this.lastBlinkAt > 150) {
          this.inBlink = true; this.peak = x; this.samples = 0;
        }
      } else {
        this.samples++;
        if (x > this.peak) this.peak = x;
        if (x < this.threshold * 0.5 || this.samples > 256) {
          // blinks last ~100-400 ms; ignore long artefacts (movement)
          if (this.samples >= 20 && this.samples <= 256) {
            this.lastBlinkAt = this.n;
            const strength = Math.max(1, Math.min(255, Math.round(this.peak / 8)));
            this.onBlink(strength);
          }
          this.inBlink = false;
        }
      }
    }
  }

  /* ------------- Serial connection ------------- */
  class MindWaveSerial {
    constructor(onPacket, onStatus) {
      this.onPacket = onPacket;
      this.onStatus = onStatus || (() => {});
      this.parser = new ThinkGearParser(onPacket);
      this.port = null;
      this.reader = null;
      this.keepReading = false;
    }

    static isSupported() {
      return typeof navigator !== 'undefined' && 'serial' in navigator;
    }

    async connect() {
      if (!MindWaveSerial.isSupported()) {
        throw new Error('This browser cannot talk to the headset. Use Google Chrome or Microsoft Edge on a Windows, Mac, Linux or ChromeOS computer.');
      }
      // Offer both normal COM ports (paired headset on Windows/Mac) and
      // Bluetooth RFCOMM serial devices (Chrome 117+).
      this.port = await navigator.serial.requestPort({ allowedBluetoothServiceClassIds: [SPP_UUID] });
      await this.port.open({ baudRate: BAUD, bufferSize: 4096 });
      this.onStatus('connected');
      this.keepReading = true;
      this._readLoop();
    }

    async _readLoop() {
      while (this.port && this.port.readable && this.keepReading) {
        this.reader = this.port.readable.getReader();
        try {
          for (;;) {
            const { value, done } = await this.reader.read();
            if (done) break;
            if (value) this.parser.push(value);
          }
        } catch (err) {
          console.warn('Serial read error', err);
          this.onStatus('error', err);
        } finally {
          try { this.reader.releaseLock(); } catch (_) { /* ignore */ }
        }
        if (!this.keepReading) break;
        // readable may become null if the device disappeared
        if (!this.port.readable) break;
      }
      if (this.keepReading) {
        this.keepReading = false;
        this.onStatus('disconnected');
      }
    }

    async disconnect() {
      this.keepReading = false;
      try { if (this.reader) await this.reader.cancel(); } catch (_) { /* ignore */ }
      try { if (this.port) await this.port.close(); } catch (_) { /* ignore */ }
      this.port = null;
      this.onStatus('disconnected');
    }
  }

  /* ------------- Simulator (developer testing only) -------------
   * Produces real ThinkGear byte packets and feeds them through the same
   * parser, so the whole pipeline can be tested without a headset.
   * Enabled only by opening the site with ?simulate in the URL.
   */
  function encodePacket(rows) {
    const payload = [];
    rows.forEach(r => payload.push(...r));
    let sum = 0;
    payload.forEach(b => { sum += b; });
    return Uint8Array.from([0xaa, 0xaa, payload.length, ...payload, (~sum) & 0xff]);
  }

  class SimulatedMindWave {
    constructor(onPacket, onStatus) {
      this.parser = new ThinkGearParser(onPacket);
      this.onStatus = onStatus || (() => {});
      this.t = 0;
    }
    async connect() {
      this.onStatus('connected');
      let tick = 0;
      this.timer = setInterval(() => {
        tick++;
        // 64 raw samples every 125 ms = 512 Hz
        for (let k = 0; k < 64; k++) {
          this.t++;
          let raw = Math.round(60 * Math.sin(this.t / 512 * 2 * Math.PI * 10) + 30 * (Math.random() - 0.5));
          if (tick % 40 < 2) raw += Math.round(900 * Math.sin(((tick % 40) * 64 + k) / 128 * Math.PI)); // blink every 5 s
          const u = raw & 0xffff;
          this.parser.push(encodePacket([[0x80, 2, u >> 8, u & 0xff]]));
        }
        if (tick % 8 === 0) { // once a second
          const s = tick / 8;
          const att = Math.max(0, Math.min(100, Math.round(50 + 30 * Math.sin(s / 7) + 10 * (Math.random() - 0.5))));
          const med = Math.max(0, Math.min(100, Math.round(50 + 30 * Math.cos(s / 9) + 10 * (Math.random() - 0.5))));
          const power = [];
          [800000, 300000, 60000, 40000, 30000, 25000, 10000, 5000].forEach(base => {
            const val = Math.round(base * (0.4 + Math.random()));
            power.push(val >> 16 & 0xff, val >> 8 & 0xff, val & 0xff);
          });
          this.parser.push(encodePacket([[0x02, 0], [0x83, 24, ...power], [0x04, att], [0x05, med]]));
        }
      }, 125);
    }
    async disconnect() {
      clearInterval(this.timer);
      this.onStatus('disconnected');
    }
  }

  global.ThinkGear = { BANDS, ThinkGearParser, BlinkDetector, MindWaveSerial, SimulatedMindWave, encodePacket };
})(window);
