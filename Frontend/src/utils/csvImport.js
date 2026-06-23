const SPLIT_TAGS_REGEX = /[;,|]/;

export const CSV_FIELD_OPTIONS = [
  { value: '', label: 'Ignore' },
  { value: 'title', label: 'Title' },
  { value: 'username', label: 'Username' },
  { value: 'password', label: 'Password' },
  { value: 'url', label: 'URL' },
  { value: 'remarks', label: 'Notes' },
  { value: 'tags', label: 'Tags' },
  { value: 'folder', label: 'Folder' },
  { value: 'expires', label: 'Expires' }
];

const normalizeHeader = (value) => {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
};

const firstNonEmpty = (...values) => {
  for (const value of values) {
    const text = String(value || '').trim();
    if (text) return text;
  }
  return '';
};

const parseCsvLine = (line) => {
  const out = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];

    if (char === '"') {
      const nextChar = line[i + 1];
      if (inQuotes && nextChar === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (char === ',' && !inQuotes) {
      out.push(current.trim());
      current = '';
      continue;
    }

    current += char;
  }

  out.push(current.trim());
  return out.map((value) => value.replace(/^"|"$/g, '').trim());
};

const toCanonicalKey = (header) => {
  const key = normalizeHeader(header);

  if (['title', 'name', 'secretname', 'accountname', 'itemname', 'servicename'].includes(key)) return 'title';
  if (['username', 'user', 'userid', 'login', 'loginname', 'email', 'emailaddress', 'usernameemail'].includes(key)) return 'username';
  if (['password', 'passcode', 'passwd'].includes(key)) return 'password';
  if (['url', 'website', 'site', 'webaddress', 'loginurl'].includes(key)) return 'url';
  if (['remarks', 'notes', 'note', 'description', 'comments'].includes(key)) return 'remarks';
  if (['tags', 'tag', 'labels', 'label', 'categories'].includes(key)) return 'tags';
  if (['folder', 'group', 'groupname', 'vault', 'category'].includes(key)) return 'folder';
  if (['expires', 'expiry', 'expiration', 'expirydate', 'expireson'].includes(key)) return 'expires';

  return null;
};

export const parsePasswordCsvTable = (csvText) => {
  const lines = String(csvText || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length < 2) {
    return { headers: [], rows: [], suggestedMapping: {} };
  }

  const headers = parseCsvLine(lines[0]);
  const rows = lines.slice(1).map((line) => parseCsvLine(line));
  const suggestedMapping = {};

  headers.forEach((header, idx) => {
    suggestedMapping[idx] = toCanonicalKey(header) || '';
  });

  return { headers, rows, suggestedMapping };
};

export const mapPasswordCsvRows = ({ headers = [], rows = [], mapping = {} }) => {
  const records = [];

  for (let i = 0; i < rows.length; i += 1) {
    const values = rows[i] || [];
    const row = {};

    for (let idx = 0; idx < headers.length; idx += 1) {
      const canonical = mapping[idx] || '';
      if (!canonical) continue;
      row[canonical] = values[idx] || '';
    }

    const title = firstNonEmpty(
      row.title,
      row.username && row.url ? `${row.username} @ ${row.url}` : '',
      row.username,
      row.url,
      `Imported Entry ${i + 1}`
    );

    const tags = String(row.tags || '')
      .split(SPLIT_TAGS_REGEX)
      .map((tag) => tag.trim())
      .filter(Boolean);

    const entry = {
      title,
      username: String(row.username || '').trim(),
      password: String(row.password || '').trim(),
      url: String(row.url || '').trim(),
      remarks: String(row.remarks || '').trim(),
      expires: String(row.expires || '').trim(),
      tags,
      folder: String(row.folder || '').trim()
    };

    const hasUsefulValue = Boolean(entry.title || entry.username || entry.password || entry.url || entry.remarks);
    if (hasUsefulValue) {
      records.push(entry);
    }
  }

  return records;
};

export const parsePasswordCsv = (csvText) => {
  const table = parsePasswordCsvTable(csvText);
  return mapPasswordCsvRows({
    headers: table.headers,
    rows: table.rows,
    mapping: table.suggestedMapping
  });
};
