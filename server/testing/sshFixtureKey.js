'use strict';
const { utils } = require('ssh2');

// ssh2's Ed25519 fixture generator can strip a legitimate leading zero byte
// from the public key, occasionally producing malformed OpenSSH serialization.
// Discard only invalid freshly generated test keys, never retry an assertion,
// accept an invalid key, or change production key parsing or host verification.
function generateTestEd25519PrivateKey() {
  for (let attempt = 0; attempt < 16; attempt += 1) {
    const key = utils.generateKeyPairSync('ed25519').private;
    const parsed = utils.parseKey(key);
    if (!(parsed instanceof Error) && !Array.isArray(parsed) &&
        parsed.type === 'ssh-ed25519' && parsed.isPrivateKey()) return key;
  }
  throw new Error('Could not generate a valid ephemeral Ed25519 fixture key');
}

module.exports = { generateTestEd25519PrivateKey };
