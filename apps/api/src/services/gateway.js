// Payment gateway adapter. Open decision 1 in the work plan: pick the Bangladesh gateway after checking
// sandbox access and whether it can refund the seller after a resale. Only the sandbox is implemented.
//
// A real adapter must expose the same three functions:
//   createSession({ paymentId, amount, user }) -> { providerRef, checkoutUrl }
//   verify(providerRef)                         -> 'succeeded' | 'failed' | 'pending'
//   refund({ providerRef, amount })             -> { providerRef, ok }
const crypto = require('crypto');
const config = require('../config');

const sandbox = {
  mode: 'sandbox',
  async createSession({ paymentId }) {
    const providerRef = `sbx_${crypto.randomBytes(8).toString('hex')}`;
    return { providerRef, checkoutUrl: `sandbox://pay/${paymentId}` };
  },
  async refund() {
    return { providerRef: `sbxr_${crypto.randomBytes(8).toString('hex')}`, ok: true };
  },
};

function getGateway() {
  if (config.paymentMode === 'sandbox') return sandbox;
  throw new Error(`Payment mode "${config.paymentMode}" is not implemented`);
}
module.exports = { getGateway };
