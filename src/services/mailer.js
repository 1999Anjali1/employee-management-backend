const nodemailer = require('nodemailer');
const config = require('../config');

const transporter = config.email.user
  ? nodemailer.createTransport({ service: 'gmail', auth: { user: config.email.user, pass: config.email.pass } })
  : null;

/** Without email settings, the link is printed in the terminal so the flow still works in development. */
async function sendPasswordLink(to, link, isNew) {
  const subject = isNew ? 'Set up your EMS Suite account' : 'Reset your EMS Suite password';
  const text = `${isNew ? 'An account was created for you.' : 'We received a request to reset your password.'}\n\nOpen this link within ${isNew ? '3 days' : '1 hour'} to choose a password:\n${link}\n\nIf you did not expect this email, you can ignore it.`;
  if (!transporter) {
    if (!config.production) console.log(`[email] ${subject} -> ${to}\n${link}`);
    return false;
  }
  await transporter.sendMail({ from: `"EMS Suite" <${config.email.user}>`, to, subject, text });
  return true;
}

module.exports = { sendPasswordLink };
