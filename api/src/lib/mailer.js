const nodemailer = require('nodemailer');

function isSendingQuotaError(error) {
  const status = Number(error.responseCode);
  if (status < 400 || status >= 600 || !Number.isFinite(status)) return false;
  const message = `${error.response || ''} ${error.message || ''}`;
  return /(?:daily|monthly)\s+(?:e-?mail\s+)?sending\s+(?:quota|limit)|(?:e-?mail\s+)?sending\s+(?:quota|limit)\s+(?:exceeded|reached)/i.test(message);
}

function smtpOptions(prefix) {
  return {
    host: process.env[`${prefix}HOST`],
    port: parseInt(process.env[`${prefix}PORT`] || '587', 10),
    secure: process.env[`${prefix}SECURE`] === 'true',
    auth: {
      user: process.env[`${prefix}USER`],
      pass: process.env[`${prefix}PASS`],
    },
  };
}

function getMailer() {
  if (!process.env.SMTP_HOST) return null;
  const primary = nodemailer.createTransport(smtpOptions('SMTP_'));

  return {
    async sendMail(payload) {
      try {
        return await primary.sendMail(payload);
      } catch (error) {
        if (!process.env.SMTP_FALLBACK_HOST || !isSendingQuotaError(error)) throw error;

        const options = smtpOptions('SMTP_FALLBACK_');
        if (!options.auth.user || !options.auth.pass) {
          throw new Error('Primary SMTP sending quota exceeded; SMTP_FALLBACK_USER and SMTP_FALLBACK_PASS are required', { cause: error });
        }

        console.warn('[EMAIL] Primary SMTP sending quota exceeded; trying fallback SMTP.');
        const fallback = nodemailer.createTransport(options);
        return fallback.sendMail({
          ...payload,
          from: `"GreenDii" <${process.env.SMTP_FALLBACK_FROM || options.auth.user}>`,
          replyTo: payload.replyTo || payload.from,
        });
      }
    },
  };
}

module.exports = { getMailer };
