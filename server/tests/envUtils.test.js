'use strict';

const assert = require('assert');
const test = require('node:test');

const {
  getEnvReport,
  normalizeEnv,
  sanitizedValue,
  validateEnv,
} = require('../utils/env');

test('normalizeEnv mirrors MONGODB_URI into MONGO_URI', () => {
  const normalized = normalizeEnv({ MONGODB_URI: 'mongodb://example/app' });

  assert.equal(normalized.MONGO_URI, 'mongodb://example/app');
  assert.equal(normalized.MONGODB_URI, 'mongodb://example/app');
});

test('getEnvReport flags required database and jwt settings', () => {
  const report = getEnvReport({});

  assert.equal(report.ok, false);
  assert.deepEqual(report.errors.map((item) => item.key), ['MONGO_URI', 'JWT_SECRET']);
});

test('getEnvReport validates URLs and MPESA environment values', () => {
  const report = getEnvReport({
    MONGO_URI: 'mongodb://example/app',
    JWT_SECRET: 'long-enough-secret',
    MPESA_ENV: 'live',
    CLIENT_URL: 'not-a-url',
  });

  assert.equal(report.ok, false);
  assert.deepEqual(
    report.errors.map((item) => item.key),
    ['MPESA_ENV', 'CLIENT_URL']
  );
});

test('getEnvReport rejects short production secrets without exposing values', () => {
  const report = getEnvReport({
    NODE_ENV: 'production',
    MONGO_URI: 'mongodb://example/app',
    JWT_SECRET: 'short-but-ok',
    CLIENT_URL: 'https://isp.example.com',
    DATA_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  });

  assert.equal(report.ok, false);
  assert.deepEqual(report.errors.map((item) => item.key), ['JWT_SECRET']);
  assert.equal(report.sanitized.JWT_SECRET, '<set:12 chars>');
  assert.equal(report.sanitized.MONGO_URI, '<set>');
});

test('validateEnv fails before startup on invalid production configuration without exposing secrets', () => {
  const secret = 'short-but-private';
  assert.throws(() => validateEnv({ NODE_ENV: 'production', MONGO_URI: 'mongodb://example/app', JWT_SECRET: secret }), (error) => {
    assert.equal(error.code, 'CONFIG_INVALID');
    assert.match(error.message, /JWT_SECRET/);
    assert.match(error.message, /DATA_ENCRYPTION_KEY/);
    assert.equal(error.message.includes(secret), false);
    assert.equal(error.message.includes('mongodb://example/app'), false);
    return true;
  });
});

test('validateEnv accepts a valid production keyring and strong JWT secret', () => {
  const env = {
    NODE_ENV: 'production', MONGO_URI: 'mongodb://example/app',
    JWT_SECRET: 'a-production-secret-with-more-than-32-characters',
    DATA_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
    CLIENT_URL: 'https://isp.example.com',
  };
  assert.equal(validateEnv(env).NODE_ENV, 'production');
});

test('sanitizedValue redacts known secrets', () => {
  assert.equal(sanitizedValue('JWT_SECRET', 'super-secret-value'), '<set:18 chars>');
  assert.equal(sanitizedValue('CLIENT_URL', 'https://isp.example.com'), 'https://isp.example.com');
});

test('getEnvReport requires and validates a production data-encryption key', () => {
  const missing = getEnvReport({
    NODE_ENV: 'production',
    MONGO_URI: 'mongodb://example/app',
    JWT_SECRET: 'a-production-jwt-secret-that-is-long-enough',
    CLIENT_URL: 'https://isp.example.com',
  });
  assert.equal(missing.ok, false);
  assert.deepEqual(missing.errors.map((item) => item.key), ['DATA_ENCRYPTION_KEY']);

  const invalid = getEnvReport({
    NODE_ENV: 'production',
    MONGO_URI: 'mongodb://example/app',
    JWT_SECRET: 'a-production-jwt-secret-that-is-long-enough',
    CLIENT_URL: 'https://isp.example.com',
    DATA_ENCRYPTION_KEY: 'too-short',
  });
  assert.equal(invalid.ok, false);
  assert.deepEqual(invalid.errors.map((item) => item.key), ['DATA_ENCRYPTION_KEY']);
});

test('validateEnv writes MongoDB aliases back onto provided env object', () => {
  const env = {
    MONGODB_URI: 'mongodb://example/app',
    JWT_SECRET: 'long-enough-secret',
  };

  const normalized = validateEnv(env);

  assert.equal(normalized.MONGO_URI, 'mongodb://example/app');
  assert.equal(env.MONGO_URI, 'mongodb://example/app');
  assert.equal(env.MONGODB_URI, 'mongodb://example/app');
});
