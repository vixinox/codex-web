import assert from 'node:assert/strict'
import test from 'node:test'

import { validateOutboundUrl, validateProjectName } from './security.js'

void test('accepts outbound URLs without host or scheme allowlists', () => {
  assert.equal(validateOutboundUrl('https://api.example.com/'), 'https://api.example.com')
  assert.equal(validateOutboundUrl('http://evil.example.com'), 'http://evil.example.com')
  assert.equal(validateOutboundUrl('https://127.0.0.1'), 'https://127.0.0.1')
  assert.equal(validateOutboundUrl('https://10.0.0.2'), 'https://10.0.0.2')
  assert.equal(validateOutboundUrl('ftp://evil.example.com'), 'ftp://evil.example.com')
  assert.throws(() => validateOutboundUrl('https://user:password@api.example.com'))
})

void test('accepts safe project directory names and rejects traversal', () => {
  assert.equal(validateProjectName('demo-project_1'), 'demo-project_1')
  for (const name of ['..', '.', '../escape', 'nested/project', ''])
    assert.throws(() => validateProjectName(name))
})
