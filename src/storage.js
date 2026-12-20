import { createHash, randomUUID } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { requireThat as check } from './definition.js';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const size = 200000;
const chunk = (record,i) => 'chunk:' + record.blob + ':' + i;

// Only temporary settings, saved summaries and recovery payloads need
// splitting. Index rows remain small and can be listed independently.
export function payloadStore(store) {
  async function drop(record) {
    if (!record?.blob) return;
    for (let i=0;i<record.count;i++) await store.delete(chunk(record,i));
  }
  async function get(key) {
    const record = await store.get(key);
    if (!record?.blob) return record; // existing records
    let encoded = '';
    for (let i=0;i<record.count;i++) {
      const part = await store.get(chunk(record,i));
      check(typeof part === 'string', 'Incomplete stored settings. No changes applied.');
      encoded += part;
    }
    const bytes = Buffer.from(encoded,'base64');
    check(bytes.length === record.length && digest(bytes) === record.sha, 'Stored settings failed verification.');
    return JSON.parse(gunzipSync(bytes));
  }
  async function put(key,value) {
    const previous = await store.get(key);
    const bytes = gzipSync(JSON.stringify(value));
    const encoded = bytes.toString('base64');
    const record = {blob:randomUUID(),sha:digest(bytes),length:bytes.length,count:Math.ceil(encoded.length / size)};
    try {
      for (let i=0;i<record.count;i++) await store.put(chunk(record,i),encoded.slice(i*size,(i+1)*size));
      await store.put(key,record);
    } catch (err) {
      if ((await store.get(key))?.blob !== record.blob) await drop(record);
      throw err;
    }
    await drop(previous);
  }
  async function remove(key) {
    const previous = await store.get(key);
    await store.delete(key);
    await drop(previous);
  }
  return {get,put,delete:remove};
}
