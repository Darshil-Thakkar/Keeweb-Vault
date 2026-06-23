const parseAllowedEmailDomains = () => {
    const raw = String(process.env.ALLOWED_EMAIL_DOMAINS || '').trim();
    const domains = raw
        .split(',')
        .map((domain) => domain.trim().toLowerCase().replace(/^@+/, ''))
        .filter(Boolean);

    const unique = [...new Set(domains)];

    if (unique.length === 0) {
        throw new Error('ALLOWED_EMAIL_DOMAINS must be configured with one or more domains');
    }

    return unique;
};

export const allowedEmailDomains = Object.freeze(parseAllowedEmailDomains());

const allowedEmailDomainSet = new Set(allowedEmailDomains);

export const normalizeEmail = (email) => String(email || '').trim().toLowerCase();

export const getEmailDomain = (email) => {
    const normalizedEmail = normalizeEmail(email);
    const atIndex = normalizedEmail.lastIndexOf('@');

    if (atIndex <= 0 || atIndex === normalizedEmail.length - 1) {
        return '';
    }

    return normalizedEmail.slice(atIndex + 1);
};

export const isAllowedEmailDomain = (email) => {
    const domain = getEmailDomain(email);
    return Boolean(domain) && allowedEmailDomainSet.has(domain);
};
