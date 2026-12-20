const { sendEmail } = require('./email')

async function sendSignupEmail(email, code) {
  const subject = 'Your Gatherlane verification code'
  const text = 'Welcome to Gatherlane. Your verification code is ' + code +
    '. It expires in 5 minutes. If you did not request it, ignore this email. Never share this code.'
  await sendEmail({ to: email, subject, text, html: `
    <!doctype html>
    <html lang="en"><body style="margin:0;background:#f4eefb;color:#261739;font-family:Arial,sans-serif">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:24px 12px">
        <tr><td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;background:#fff;border:1px solid #e9def5;border-radius:16px">
            <tr><td style="padding:26px 24px;background:#28183f;color:#fff;border-radius:16px 16px 0 0">
              <span style="display:inline-block;background:#8651c2;padding:8px 12px;border-radius:10px;font-weight:bold">G</span>
              <strong style="margin-left:8px">Gatherlane</strong>
            </td></tr>
            <tr><td style="padding:26px 24px;line-height:1.55">
              <h1 style="font-size:22px;margin:0 0 12px">Verify your email</h1>
              <p>Welcome to Gatherlane. Enter this code to finish setting up your account.</p>
              <p style="color:#46257c;background:#f2e8fd;border-radius:10px;padding:14px;text-align:center;font-size:30px;font-weight:bold;letter-spacing:5px">${code}</p>
              <p>The code expires in <strong>5 minutes</strong>. Never share it with anyone.</p>
              <p style="font-size:13px;color:#635873;margin-bottom:0">If you did not request this code, you can ignore this email.</p>
            </td></tr>
          </table>
        </td></tr>
      </table>
    </body></html>`,
  })
}

module.exports = { sendSignupEmail }
