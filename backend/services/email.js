const nodemailer = require('nodemailer')

function brevoConfig() {
  return { key: process.env.BREVO_API_KEY?.trim(), from: process.env.MAIL_FROM?.trim() }
}

function gmailConfig() {
  return { user: process.env.EMAIL_USER?.trim() || process.env.GMAIL_USER?.trim(),
    pass: (process.env.EMAIL_PASS || process.env.GMAIL_APP_PASSWORD || '').replace(/\s/g, '') }
}

function emailEnabled() {
  const { key, from } = brevoConfig()
  if (key || process.env.NODE_ENV === 'production') return Boolean(key && from)
  const { user, pass } = gmailConfig()
  return Boolean((process.env.SMTP_URL && process.env.MAIL_FROM) ||
    (user && pass.length === 16))
}

async function sendEmail({ to, subject, text, html }) {
  if (!emailEnabled()) throw new Error('Email delivery is not configured.')
  const { key, from: sender } = brevoConfig()
  if (key) {
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      headers: { 'api-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sender: { name: 'Gatherlane', email: sender }, to: [{ email: to }], subject,
        ...(html ? { htmlContent: html } : { textContent: text }),
      }),
    })
    if (!response.ok) {
      console.warn('Brevo rejected transactional email with HTTP ' + response.status)
      throw new Error('Email provider did not accept the message.')
    }
    return
  }
  const smtp = Boolean(process.env.SMTP_URL && process.env.MAIL_FROM)
  const { user, pass } = gmailConfig()
  const from = smtp ? process.env.MAIL_FROM : user
  const transport = nodemailer.createTransport(smtp ? process.env.SMTP_URL : {
    service: 'gmail',
    auth: { user: from, pass },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  })
  const result = await transport.sendMail({ from, to, subject, text, html })
  if (!result.accepted?.length) throw new Error('Email recipient was not accepted.')
}

module.exports = { emailEnabled, sendEmail }
