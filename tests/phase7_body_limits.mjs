import assert from 'node:assert/strict';
import { readBody } from '../src/worker.js';

const encoder = new TextEncoder();
const maxBytes = 5000;
const prefix = '{"value":"';
const suffix = '"}';
const exact = `${prefix}${'x'.repeat(maxBytes - prefix.length - suffix.length)}${suffix}`;
assert.equal(encoder.encode(exact).byteLength, maxBytes);
assert.equal((await readBody(new Request('https://luxentia.test/api/test', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: exact,
}), maxBytes)).value.length, maxBytes - prefix.length - suffix.length,
'A valid body exactly at the UTF-8 byte limit is accepted without Content-Length.');

const multibyte = JSON.stringify({ value: '🌍'.repeat(1300) });
assert.ok(multibyte.length < maxBytes, 'The Unicode regression fixture is short in UTF-16 code units.');
assert.ok(encoder.encode(multibyte).byteLength > maxBytes, 'The Unicode regression fixture exceeds the UTF-8 byte limit.');
await assert.rejects(readBody(new Request('https://luxentia.test/api/test', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: multibyte,
}), maxBytes), /Request is too large/,
'Multibyte JSON is rejected by actual byte size rather than JavaScript string length.');

let pulled = false;
let canceled = false;
const declaredOversizeStream = new ReadableStream({
  pull(controller) { pulled = true; controller.enqueue(encoder.encode('{"value":"unused"}')); },
  cancel() { canceled = true; },
}, { highWaterMark: 0 });
const declaredOversizeRequest = {
  headers: new Headers({ 'content-type': 'application/json', 'content-length': String(maxBytes + 1) }),
  body: declaredOversizeStream,
};
await assert.rejects(readBody(declaredOversizeRequest, maxBytes), /Request is too large/,
'An oversized declared Content-Length is rejected before reading the body.');
assert.equal(pulled, false, 'Oversized declared bodies are not read.');
assert.equal(canceled, false, 'The stream is untouched when the declared size already exceeds the cap.');

let remainderCanceled = false;
const chunkedOversizeStream = new ReadableStream({
  pull(controller) {
    controller.enqueue(encoder.encode('{"value":"'));
    controller.enqueue(encoder.encode('🧭'.repeat(1400)));
    controller.enqueue(encoder.encode('"}'));
  },
  cancel() { remainderCanceled = true; },
}, { highWaterMark: 0 });
await assert.rejects(readBody(new Request('https://luxentia.test/api/test', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: chunkedOversizeStream, duplex: 'half',
}), maxBytes), /Request is too large/,
'Chunked bodies without Content-Length stop as soon as the streamed byte cap is exceeded.');
assert.equal(remainderCanceled, true, 'The oversized request stream is canceled at the byte cap.');

await assert.rejects(readBody(new Request('https://luxentia.test/api/test', {
  method: 'POST', headers: { 'content-type': 'application/json', 'content-length': '1' }, body: '{"ok":true}',
}), maxBytes), /Please send valid form data/,
'Mismatched Content-Length is rejected instead of trusted.');

await assert.rejects(readBody(new Request('https://luxentia.test/api/test', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: new Uint8Array([0xff]),
}), maxBytes), /Please send valid form data/,
'Malformed UTF-8 is rejected before JSON parsing.');

console.log('Phase 7 request-body tests passed: exact byte boundary, Unicode, declared and chunked oversize bodies, length mismatch, stream cancellation, and malformed UTF-8.');
