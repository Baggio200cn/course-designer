'use strict';
// Loaded only in child processes which run the allowlisted transport-fixture checks.
const deny = () => { throw new Error('事故回放禁止联网'); };
require('net').Socket.prototype.connect = deny;
global.fetch = async () => deny();
