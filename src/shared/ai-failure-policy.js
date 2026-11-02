'use strict';

// Survives legacy handlers that serialize an Error to just its message.
// A provider/budget failure is not evidence that trying every lesson will help.
function stopsBatch(result) {
  const error = result?.error || result?.message || result || '';
  return /\[MOMA_(?:UPSTREAM|RESPONSE|TRUNCATED)\]/.test(String(error));
}

module.exports = { stopsBatch };
