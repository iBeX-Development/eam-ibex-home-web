import * as ort from 'onnxruntime-web/wasm';
import wasm from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm?url';
import mjs from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs?url';
import { softmax } from './evaluation.js';

ort.env.wasm.numThreads = 1;
ort.env.wasm.proxy = false;
ort.env.wasm.wasmPaths = {
  wasm: new URL(wasm, self.location.origin).href,
  mjs: new URL(mjs, self.location.origin).href,
};

export async function evaluateNetwork(model, values, shape) {
  const session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'] });
  try {
    const result = [];
    const rows = shape[0];
    const stride = values.length / rows;
    for (let first = 0; first < rows; first += 12) {
      const size = Math.min(12, rows - first);
      const tensor = new ort.Tensor('float32', values.subarray(first * stride, (first + size) * stride), [size, ...shape.slice(1)]);
      const { logits } = await session.run({ input: tensor });
      if (logits.data.length !== size * 3) throw new Error('Unexpected model output shape.');
      for (let row = 0; row < size; row++) result.push(softmax(Array.from(logits.data.subarray(row * 3, (row + 1) * 3))));
      logits.dispose();
      tensor.dispose();
    }
    return result;
  } finally {
    await session.release();
  }
}
