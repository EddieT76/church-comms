import createRNNWasmModuleSync from "./vendor/rnnoise-sync.js";

const FRAME = 480;

class RnnoiseProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ok = false;
    this.filled = 0;
    this.pending = 0;
    this.input = new Float32Array(FRAME);
    this.output = new Float32Array(FRAME * 2);
    try {
      this.wasm = createRNNWasmModuleSync();
      this.state = this.wasm._rnnoise_create();
      this.ptr = this.wasm._malloc(FRAME * 4);
      this.ok = !!(this.state && this.ptr);
    } catch (err) {
      this.port.postMessage({ error: String(err) });
    }
  }

  denoise(frame) {
    const wasm = this.wasm;
    const heap = wasm.HEAPF32;
    const off = this.ptr >> 2;
    for (let i = 0; i < FRAME; i++) heap[off + i] = frame[i] * 32768;
    wasm._rnnoise_process_frame(this.state, this.ptr, this.ptr);
    const out = new Float32Array(FRAME);
    for (let i = 0; i < FRAME; i++) out[i] = heap[off + i] / 32768;
    return out;
  }

  process(inputs, outputs) {
    const inn = inputs[0] && inputs[0][0];
    const out = outputs[0] && outputs[0][0];
    if (!out) return true;
    if (!inn || !this.ok) {
      if (inn) out.set(inn);
      else out.fill(0);
      return true;
    }

    let i = 0;
    while (i < inn.length) {
      const n = Math.min(FRAME - this.filled, inn.length - i);
      this.input.set(inn.subarray(i, i + n), this.filled);
      this.filled += n;
      i += n;
      if (this.filled === FRAME) {
        const clean = this.denoise(this.input);
        if (this.pending + FRAME > this.output.length) {
          const bigger = new Float32Array(this.output.length * 2);
          bigger.set(this.output.subarray(0, this.pending));
          this.output = bigger;
        }
        this.output.set(clean, this.pending);
        this.pending += FRAME;
        this.filled = 0;
      }
    }

    let o = 0;
    while (o < out.length && this.pending > 0) {
      const n = Math.min(out.length - o, this.pending);
      out.set(this.output.subarray(0, n), o);
      this.output.copyWithin(0, n, this.pending);
      this.pending -= n;
      o += n;
    }
    if (o < out.length) out.fill(0, o);
    return true;
  }
}

registerProcessor("rnnoise", RnnoiseProcessor);
