const EMAIL_PROVIDER = String(process.env.TWO_FA_EMAIL_PROVIDER || 'log').trim().toLowerCase();
const SMS_PROVIDER = String(process.env.TWO_FA_SMS_PROVIDER || 'log').trim().toLowerCase();
const APP_NAME = String(process.env.TWO_FA_APP_NAME || 'KeeWeb').trim() || 'KeeWeb';
const SMS_SENDER = String(process.env.TWO_FA_SMS_SENDER || '').trim();
const EMAIL_FROM = String(process.env.TWO_FA_EMAIL_FROM || '').trim();
const ALLOW_INSECURE_OTP_LOG = String(process.env.ALLOW_INSECURE_OTP_LOG || '').trim().toLowerCase() === 'true';

const fetchJson = async (url, options = {}) => {
    const response = await fetch(url, options);
    const bodyText = await response.text();

    if (!response.ok) {
        throw new Error(`Provider request failed (${response.status}): ${bodyText.slice(0, 300)}`);
    }

    if (!bodyText) return null;
    try {
        return JSON.parse(bodyText);
    } catch {
        return null;
    }
};

const maskEmail = (value) => {
    const normalized = String(value || '').trim().toLowerCase();
    const [localPart, domain] = normalized.split('@');
    if (!localPart || !domain) return '';
    if (localPart.length <= 2) return `${localPart[0] || '*'}***@${domain}`;
    return `${localPart.slice(0, 2)}***@${domain}`;
};

const maskMobile = (value) => {
    const normalized = String(value || '').trim();
    if (!normalized) return '';
    const visible = normalized.replace(/\D/g, '');
    if (visible.length < 4) return '***';
    return `***${visible.slice(-4)}`;
};

const sendEmailViaResend = async ({ to, code, expiresMinutes }) => {
    const apiKey = String(process.env.RESEND_API_KEY || '').trim();
    if (!apiKey || !EMAIL_FROM) {
        throw new Error('Resend email provider is not configured');
    }

    await fetchJson('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            from: EMAIL_FROM,
            to: [to],
            subject: `${APP_NAME} security code`,
            html: `<p>Your ${APP_NAME} verification code is <strong>${code}</strong>.</p><p>This code expires in ${expiresMinutes} minutes.</p><p>If this wasn't you, ignore this message.</p>`
        })
    });
};

const sendSmsViaTwilio = async ({ to, code, expiresMinutes }) => {
    const accountSid = String(process.env.TWILIO_ACCOUNT_SID || '').trim();
    const authToken = String(process.env.TWILIO_AUTH_TOKEN || '').trim();
    if (!accountSid || !authToken || !SMS_SENDER) {
        throw new Error('Twilio SMS provider is not configured');
    }

    const body = new URLSearchParams();
    body.set('To', to);
    body.set('From', SMS_SENDER);
    body.set('Body', `${APP_NAME} security code: ${code}. Expires in ${expiresMinutes} minutes.`);

    await fetchJson(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`, {
        method: 'POST',
        headers: {
            Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`,
            'Content-Type': 'application/x-www-form-urlencoded'
        },
        body
    });
};

const sendViaWebhook = async ({ provider, payload }) => {
    const url = String(process.env[provider] || '').trim();
    if (!url) {
        throw new Error(`Missing webhook URL for ${provider}`);
    }

    await fetchJson(url, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
    });
};

const sendEmailCode = async ({ to, code, expiresMinutes }) => {
    if (!to) return false;

    if (EMAIL_PROVIDER === 'resend') {
        await sendEmailViaResend({ to, code, expiresMinutes });
        return true;
    }

    if (EMAIL_PROVIDER === 'webhook') {
        await sendViaWebhook({
            provider: 'TWO_FA_EMAIL_WEBHOOK_URL',
            payload: {
                to,
                code,
                expiresMinutes,
                appName: APP_NAME,
                channel: 'email'
            }
        });
        return true;
    }

    if (ALLOW_INSECURE_OTP_LOG || process.env.NODE_ENV !== 'production') {
        console.info('[2FA] Email code delivery (development fallback)', { to, code });
        return true;
    }

    throw new Error('2FA email delivery is not configured');
};

const sendSmsCode = async ({ to, code, expiresMinutes }) => {
    if (!to) return false;

    if (SMS_PROVIDER === 'twilio') {
        await sendSmsViaTwilio({ to, code, expiresMinutes });
        return true;
    }

    if (SMS_PROVIDER === 'webhook') {
        await sendViaWebhook({
            provider: 'TWO_FA_SMS_WEBHOOK_URL',
            payload: {
                to,
                code,
                expiresMinutes,
                appName: APP_NAME,
                channel: 'sms'
            }
        });
        return true;
    }

    if (ALLOW_INSECURE_OTP_LOG || process.env.NODE_ENV !== 'production') {
        console.info('[2FA] SMS code delivery (development fallback)', { to, code });
        return true;
    }

    throw new Error('2FA SMS delivery is not configured');
};

export const normalizeMobileNumber = (value) => {
    const raw = String(value || '').trim();
    if (!raw) return '';

    const hasLeadingPlus = raw.startsWith('+');
    const digits = raw.replace(/\D/g, '');
    if (!digits || digits.length < 8 || digits.length > 15) return '';

    return hasLeadingPlus ? `+${digits}` : digits;
};

export const buildTwoFactorChannelSummary = ({ email, mobile }) => {
    const normalizedEmail = String(email || '').trim().toLowerCase();
    const normalizedMobile = normalizeMobileNumber(mobile);

    return {
        email: normalizedEmail ? { available: true, masked: maskEmail(normalizedEmail), target: normalizedEmail } : { available: false, masked: '', target: '' },
        sms: normalizedMobile ? { available: true, masked: maskMobile(normalizedMobile), target: normalizedMobile } : { available: false, masked: '', target: '' }
    };
};

export const sendTwoFactorCode = async ({ email, mobile, code, expiresMinutes }) => {
    const channels = buildTwoFactorChannelSummary({ email, mobile });
    const delivery = {
        email: false,
        sms: false
    };

    const failures = [];

    if (channels.email.available) {
        try {
            delivery.email = await sendEmailCode({ to: channels.email.target, code, expiresMinutes });
        } catch (error) {
            failures.push(`email: ${error.message}`);
        }
    }

    if (channels.sms.available) {
        try {
            delivery.sms = await sendSmsCode({ to: channels.sms.target, code, expiresMinutes });
        } catch (error) {
            failures.push(`sms: ${error.message}`);
        }
    }

    if (!delivery.email && !delivery.sms) {
        throw new Error(failures[0] || 'Unable to deliver two-factor code');
    }

    if (failures.length) {
        console.warn('[2FA] Partial delivery failure', { failures });
    }

    return {
        delivery,
        channels: {
            email: {
                available: channels.email.available,
                masked: channels.email.masked
            },
            sms: {
                available: channels.sms.available,
                masked: channels.sms.masked
            }
        }
    };
};
