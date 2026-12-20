import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  adminPasswordMethod
} from '../src/lib/adminPasswordPolicy.mjs';

const now = 1800000000;

const base = {
  iat: now - 60,
  exp: now + 3540,
  amr: [{method:'password', timestamp:now-60}]
};

function token(overrides={}) {
  const claims = {...base, ...overrides};
  return 'header.' +
    Buffer.from(JSON.stringify(claims)).toString('base64url') +
    '.signature';
}

const cases = [
  ['fresh password', {}, true],
  ['OTP', {amr:[{method:'otp',timestamp:now-60}]}, false],
  ['OAuth', {amr:[{method:'oauth',timestamp:now-60}]}, false],
  ['missing AMR', {amr:undefined}, false],
  ['empty AMR', {amr:[]}, false],
  ['invalid AMR object', {amr:{}}, false],
  ['null AMR entry', {amr:[null]}, false],
  ['expired token', {exp:now}, false],
  ['stale issued time', {iat:now-3600}, false],
  ['future issued time', {iat:now+31}, false],
  ['future password', {amr:[{method:'password',timestamp:now+31}]}, false],
  ['stale password', {amr:[{method:'password',timestamp:now-3601}]}, false],
  ['password before session', {amr:[{method:'password',timestamp:now-100}]}, false],
  ['mixed OAuth/password', {amr:[...base.amr,{method:'oauth',timestamp:now-60}]}, false],
  ['mixed OTP/password', {amr:[...base.amr,{method:'otp',timestamp:now-60}]}, false],
  ['invalid timestamp', {amr:[{method:'password',timestamp:'invalid'}]}, false]
];

for (const [name, claims, expected] of cases) {
  test(name, () => {
    assert.equal(adminPasswordMethod(token(claims), now), expected);
  });
}

test('malformed token rejected', () => {
  assert.equal(adminPasswordMethod('invalid', now), false);
});

test('verified administrator requires password method', () => {
  const source = readFileSync(
    new URL('../src/lib/ahvwAdmin.ts', import.meta.url), 'utf8'
  );
  assert.ok(source.includes('!adminPasswordMethod(token)'));
  assert.ok(source.indexOf('client.auth.getUser(token)') <
            source.indexOf('!adminPasswordMethod(token)'));
});

test('login requires password method before issuing cookie', () => {
  const source = readFileSync(
    new URL('../src/app/api/admin/login/route.ts', import.meta.url), 'utf8'
  );
  assert.ok(source.includes('!adminPasswordMethod(data.session.access_token)'));
  assert.ok(source.indexOf('!adminPasswordMethod(data.session.access_token)') <
            source.indexOf('store.set(ADMIN_COOKIE'));
});