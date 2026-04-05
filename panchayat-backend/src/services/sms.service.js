// ─────────────────────────────────────────────
// services/sms.service.js
// ─────────────────────────────────────────────
const axios = require('axios');

module.exports = {
  async send(phone, message) {
    if (process.env.NODE_ENV === 'development') {
      console.log(`📱 SMS to ${phone}: ${message}`);
      return true;
    }

    try {
      // MSG91 API (India's best SMS gateway - Rs. 0.18/SMS)
      await axios.post('https://api.msg91.com/api/v5/otp', {
        authkey: process.env.MSG91_KEY,
        mobile: `91${phone}`,
        message,
        sender: process.env.MSG91_SENDER || 'PNCYAT',
      });
      return true;
    } catch (err) {
      console.error('SMS failed:', err.message);
      return false;
    }
  },

  // Send to multiple recipients
  async sendBulk(phones, message) {
    return Promise.allSettled(phones.map(p => this.send(p, message)));
  },
};
