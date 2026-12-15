const nodemailer = require('nodemailer');
const config = require('../config');

let transport = null;
if (config.smtpUrl) transport = nodemailer.createTransport(config.smtpUrl);

async function sendEmail(to, subject, text) {
  if (!transport) { console.log(`[mail:dev] to=${to} subject="${subject}" body="${text}"`); return; }
  await transport.sendMail({ from: config.mailFrom, to, subject, text });
}

// Replace with a Bangladesh SMS gateway (for example an aggregator API) before production.
async function sendSms(to, text) {
  console.log(`[sms:dev] to=${to} body="${text}"`);
}

module.exports = { sendEmail, sendSms };
