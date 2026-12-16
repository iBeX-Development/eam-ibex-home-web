import { train, teachingData } from './field-models.js';

self.onmessage = async ({data}) => {
  try {
    const rows = data.demo ? await teachingData() : data.rows;
    self.postMessage({ rows, ...train(rows, data.demo) });
  } catch (e) { self.postMessage({ error: e.message }); }
};
