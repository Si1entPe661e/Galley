import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cropped } from '../src/main/crop'

test('纸张和裁切框可引用数组，多页共用，页上未给出有效值时继承父级', () => {
  const pdf = Buffer.from([
    '1 0 obj << /Type /Pages /Kids [2 0 R 3 0 R 4 0 R] /MediaBox 5 0 R /CropBox [10 0 580 780] >> endobj',
    '2 0 obj << /Type /Page /Parent 1 0 R /CropBox 6 0 R >> endobj',
    '3 0 obj << /Type /Page /Parent 1 0 R /CropBox 6 0 R >> endobj',
    '4 0 obj << /Type /Page /Parent 1 0 R /CropBox 7 0 R >> endobj',
    '5 0 obj [0 0 612 792] endobj',
    '6 0 obj\n[36 0 580 720]\nendobj',
    '7 0 obj [1 2 3] endobj'
  ].join('\n'))
  assert.deepEqual(cropped(pdf), [[36, 72], [36, 72], [10, 12]])
})
