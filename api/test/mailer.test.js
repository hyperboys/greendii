const test = require('node:test');
const assert = require('node:assert/strict');

const transports = [];
require.cache[require.resolve('nodemailer')] = {
  loaded: true,
  exports: {
    createTransport(options) {
      const transport = { options, messages: [], error: null };
      transports.push(transport);
      return {
        async sendMail(payload) {
          transport.messages.push(payload);
          if (transport.error) throw transport.error;
          return { messageId: `message-${transports.indexOf(transport)}` };
        },
      };
    },
  },
};
const { getMailer } = require('../src/lib/mailer');
const quotaError = () => Object.assign(
  new Error('Message failed: 550 You have reached your daily email sending quota.'),
  { responseCode: 550, command: 'DATA' },
);
const payload = {
  from: '"GreenDii" <wo@example.com>',
  to: 'customer@example.com',
  cc: 'cc@example.com',
  bcc: 'bcc@example.com',
  subject: 'WO-001',
  text: 'Work order',
  html: '<p>Work order</p>',
  attachments: [{ filename: 'WO.pdf', content: Buffer.from('%PDF-test') }],
};

test.beforeEach(t => {
  transports.length = 0;
  const saved = { ...process.env };
  for (const key of Object.keys(process.env)) {
    if (key.startsWith('SMTP_')) delete process.env[key];
  }
  Object.assign(process.env, {
    SMTP_HOST: 'smtp.resend.com', SMTP_PORT: '465', SMTP_SECURE: 'true',
    SMTP_USER: 'resend', SMTP_PASS: 'test-primary',
    SMTP_FALLBACK_HOST: 'smtp.gmail.com', SMTP_FALLBACK_USER: 'fallback@gmail.com',
    SMTP_FALLBACK_PASS: 'test-app-password',
  });
  t.after(() => {
    for (const key of Object.keys(process.env)) {
      if (key.startsWith('SMTP_')) delete process.env[key];
    }
    for (const [key, value] of Object.entries(saved)) {
      if (key.startsWith('SMTP_')) process.env[key] = value;
    }
  });
  t.mock.method(console, 'warn', () => {});
});

test('successful primary send keeps original payload and does not create fallback', async () => {
  const result = await getMailer().sendMail(payload);
  assert.equal(result.messageId, 'message-0');
  assert.equal(transports.length, 1);
  assert.deepEqual(transports[0].options, {
    host: 'smtp.resend.com', port: 465, secure: true,
    auth: { user: 'resend', pass: 'test-primary' },
  });
  assert.equal(transports[0].messages[0], payload);
});

test('sending quota rejection falls back once with Gmail sender and preserves content', async () => {
  const mailer = getMailer();
  transports[0].error = quotaError();
  const result = await mailer.sendMail(payload);
  assert.equal(result.messageId, 'message-1');
  assert.equal(transports.length, 2);
  assert.deepEqual(transports[1].options, {
    host: 'smtp.gmail.com', port: 587, secure: false,
    auth: { user: 'fallback@gmail.com', pass: 'test-app-password' },
  });
  assert.deepEqual(transports[1].messages, [{
    ...payload, from: '"GreenDii" <fallback@gmail.com>', replyTo: payload.from,
  }]);
  assert.equal(transports[0].messages.length, 1);
  assert.equal(console.warn.mock.calls.length, 1);
});

test('monthly sending quota in SMTP response supports configured alias and Reply-To', async () => {
  process.env.SMTP_FALLBACK_FROM = 'alias@example.com';
  const mailer = getMailer();
  transports[0].error = Object.assign(new Error('Message failed'), {
    responseCode: 450, response: '450 You have reached your monthly email sending quota.',
  });
  await mailer.sendMail({ ...payload, replyTo: 'sales@example.com' });
  assert.equal(transports[1].messages[0].from, '"GreenDii" <alias@example.com>');
  assert.equal(transports[1].messages[0].replyTo, 'sales@example.com');
});

test('non-quota and ambiguous delivery failures never use fallback', async () => {
  const errors = [
    Object.assign(new Error('Authentication failed'), { responseCode: 535 }),
    Object.assign(new Error('Mailbox quota exceeded'), { responseCode: 552 }),
    Object.assign(new Error('Recipient does not exist'), { responseCode: 550 }),
    Object.assign(new Error('Connection timed out'), { code: 'ETIMEDOUT' }),
    Object.assign(new Error('Daily email sending quota exceeded; connection lost'), { code: 'ECONNRESET' }),
    Object.assign(new Error('Rate limit exceeded'), { responseCode: 451 }),
  ];
  for (const error of errors) {
    transports.length = 0;
    const mailer = getMailer();
    transports[0].error = error;
    await assert.rejects(mailer.sendMail(payload), e => e === error);
    assert.equal(transports.length, 1);
  }
});

test('disabled fallback preserves original quota error', async () => {
  delete process.env.SMTP_FALLBACK_HOST;
  const mailer = getMailer();
  const error = quotaError();
  transports[0].error = error;
  await assert.rejects(mailer.sendMail(payload), e => e === error);
  assert.equal(transports.length, 1);
});

test('incomplete fallback configuration fails explicitly without attempting Gmail', async () => {
  delete process.env.SMTP_FALLBACK_PASS;
  const mailer = getMailer();
  const error = quotaError();
  transports[0].error = error;
  await assert.rejects(mailer.sendMail(payload), e =>
    e.message.includes('SMTP_FALLBACK_PASS are required') && e.cause === error);
  assert.equal(transports.length, 1);
});

test('fallback rejection propagates without another retry', async t => {
  const nodemailer = require('nodemailer');
  const createTransport = nodemailer.createTransport;
  const error = Object.assign(new Error('Gmail daily sending limit exceeded'), { responseCode: 550 });
  t.mock.method(nodemailer, 'createTransport', options => {
    const transport = createTransport(options);
    if (options.host === 'smtp.gmail.com') transports.at(-1).error = error;
    return transport;
  });
  const mailer = getMailer();
  transports[0].error = quotaError();
  await assert.rejects(mailer.sendMail(payload), e => e === error);
  assert.equal(transports.length, 2);
  assert.equal(transports[1].messages.length, 1);
});

test('missing primary SMTP remains unconfigured', () => {
  delete process.env.SMTP_HOST;
  assert.equal(getMailer(), null);
  assert.equal(transports.length, 0);
});
