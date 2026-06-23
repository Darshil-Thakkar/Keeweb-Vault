import React, { useEffect, useState } from 'react';
import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import TextField from '@mui/material/TextField';
import Autocomplete from '@mui/material/Autocomplete';
import InputAdornment from '@mui/material/InputAdornment';
import IconButton from '@mui/material/IconButton';
import Tooltip from '@mui/material/Tooltip';
import Popover from '@mui/material/Popover';
import Slider from '@mui/material/Slider';
import FormControlLabel from '@mui/material/FormControlLabel';
import Checkbox from '@mui/material/Checkbox';
import Button from '@mui/material/Button';
import ShuffleIcon from '@mui/icons-material/Shuffle';
import RefreshIcon from '@mui/icons-material/Refresh';

const isValidCalendarDate = (year, month, day) => {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false;
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const date = new Date(y, m - 1, d);
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d;
};

const isValidExpiryDateInput = (value) => {
  const text = String(value || '').trim();
  if (!text) return true;

  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const [year, month, day] = text.split('-');
    return isValidCalendarDate(year, month, day);
  }

  const shortDateMatch = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (shortDateMatch) {
    const first = shortDateMatch[1];
    const second = shortDateMatch[2];
    const year = shortDateMatch[3];
    // Accept both DD/MM/YYYY and MM/DD/YYYY styles.
    return isValidCalendarDate(year, first, second) || isValidCalendarDate(year, second, first);
  }

  const parsed = new Date(text);
  return !Number.isNaN(parsed.getTime());
};

export const validatePasswordEntryFields = (values = {}) => {
  const errors = {};
  const title = String(values.title || '').trim();
  const titlePattern = /^[A-Za-z0-9 _.-]{1,100}$/;

  if (!title) {
    errors.title = 'Name is required';
  } else if (!titlePattern.test(title)) {
    errors.title = 'Name can be up to 100 chars and only letters, numbers, spaces, . _ -';
  }

  const username = String(values.username || '');
  if (!username.trim()) {
    errors.username = 'Username is required';
  } else if (username.includes(' ')) {
    errors.username = 'Username cannot contain spaces';
  }

  const password = String(values.password || '');
  if (!password) {
    errors.password = 'Password is required';
  } else if (password.includes(' ')) {
    errors.password = 'Password cannot contain spaces';
  }

  const url = String(values.url || '');
  if (url && url.includes(' ')) {
    errors.url = 'URL cannot contain spaces';
  } else if (url) {
    const candidate = /^https?:\/\//i.test(url) ? url : `https://${url}`;
    try {
      // eslint-disable-next-line no-new
      new URL(candidate);
    } catch {
      errors.url = 'Enter a valid URL (example: https://example.com)';
    }
  }

  const expires = String(values.expires || '');
  if (expires && !isValidExpiryDateInput(expires)) {
    errors.expires = 'Enter a valid expiration date';
  }

  const remarks = String(values.remarks || '');
  if (remarks && !remarks.trim()) {
    errors.remarks = 'Remarks cannot be only spaces';
  }

  return errors;
};

const PasswordEntryFields = ({
  values,
  errors,
  onChange,
  onClearError,
  folderOptions,
  tagOptions
}) => {
  const [generatorAnchorEl, setGeneratorAnchorEl] = useState(null);
  const [genLength, setGenLength] = useState(12);
  const [genUppercase, setGenUppercase] = useState(true);
  const [genLowercase, setGenLowercase] = useState(true);
  const [genNumbers, setGenNumbers] = useState(true);
  const [genSpecial, setGenSpecial] = useState(true);
  const [generatedPassword, setGeneratedPassword] = useState('');

  const generatePassword = () => {
    const charset = {
      uppercase: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
      lowercase: 'abcdefghijklmnopqrstuvwxyz',
      numbers: '0123456789',
      special: '!@#$%^&*()_+~`|}{[]:;?><,./-='
    };

    let chars = '';
    if (genUppercase) chars += charset.uppercase;
    if (genLowercase) chars += charset.lowercase;
    if (genNumbers) chars += charset.numbers;
    if (genSpecial) chars += charset.special;

    if (!chars) return;

    let nextPassword = '';
    for (let i = 0; i < genLength; i += 1) {
      nextPassword += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    setGeneratedPassword(nextPassword);
  };

  useEffect(() => {
    if (generatorAnchorEl) {
      generatePassword();
    }
  }, [generatorAnchorEl, genLength, genUppercase, genLowercase, genNumbers, genSpecial]);

  const useGeneratedPassword = () => {
    onChange('password', generatedPassword);
    onClearError('password');
    setGeneratorAnchorEl(null);
  };

  return (
    <>
      <Stack spacing={{ xs: 1.75, sm: 2.25 }}>
      <Box>
        <Typography variant="subtitle2" sx={{ mb: 0 }}>
          Name <Box component="span" sx={{ color: 'error.main' }}>*</Box>
        </Typography>
        <TextField
          autoFocus
          fullWidth
          variant="outlined"
          size="small"
          autoComplete="off"
          inputProps={{ autoComplete: 'off' }}
          value={values.title}
          onChange={(e) => {
            onChange('title', e.target.value);
            onClearError('title');
          }}
          error={!!errors.title}
          helperText={errors.title}
        />
      </Box>

      <Box>
        <Typography variant="subtitle2" sx={{ mb: 0 }}>
          User Name <Box component="span" sx={{ color: 'error.main' }}>*</Box>
        </Typography>
        <TextField
          fullWidth
          variant="outlined"
          size="small"
          autoComplete="new-password"
          inputProps={{ autoComplete: 'new-password' }}
          value={values.username}
          onChange={(e) => {
            onChange('username', e.target.value);
            onClearError('username');
          }}
          error={!!errors.username}
          helperText={errors.username}
        />
      </Box>

      <Box>
        <Typography variant="subtitle2" sx={{ mb: 0 }}>
          Password <Box component="span" sx={{ color: 'error.main' }}>*</Box>
        </Typography>
        <TextField
          type="text"
          fullWidth
          variant="outlined"
          size="small"
          autoComplete="new-password"
          inputProps={{ autoComplete: 'new-password' }}
          value={values.password}
          onChange={(e) => {
            onChange('password', e.target.value);
            onClearError('password');
          }}
          error={!!errors.password}
          helperText={errors.password}
          InputProps={{
            endAdornment: (
              <InputAdornment position="end">
                <Tooltip title="Generate Password">
                  <IconButton onClick={(e) => setGeneratorAnchorEl(e.currentTarget)} edge="end">
                    <ShuffleIcon />
                  </IconButton>
                </Tooltip>
              </InputAdornment>
            )
          }}
        />
      </Box>

      <Box>
        <Typography variant="subtitle2" sx={{ mb: 0 }}>Folder</Typography>
        <Autocomplete
          freeSolo
          fullWidth
          options={folderOptions}
          value={values.folder}
          onChange={(event, newValue) => onChange('folder', newValue || '')}
          onInputChange={(event, newInputValue) => onChange('folder', newInputValue || '')}
          renderInput={(params) => (
            <TextField
              {...params}
              variant="outlined"
              size="small"
              autoComplete="off"
              inputProps={{
                ...params.inputProps,
                autoComplete: 'off'
              }}
            />
          )}
        />
      </Box>

      <Box>
        <Typography variant="subtitle2" sx={{ mb: 0 }}>URL</Typography>
        <TextField
          type="url"
          fullWidth
          variant="outlined"
          size="small"
          autoComplete="off"
          inputProps={{ autoComplete: 'off' }}
          value={values.url}
          onChange={(e) => {
            onChange('url', e.target.value);
            onClearError('url');
          }}
          error={!!errors.url}
          helperText={errors.url}
        />
      </Box>

      <Box>
        <Typography variant="subtitle2" sx={{ mb: 0 }}>Expires</Typography>
        <TextField
          type="date"
          fullWidth
          variant="outlined"
          size="small"
          value={values.expires}
          onChange={(e) => {
            onChange('expires', e.target.value);
            onClearError('expires');
          }}
          error={!!errors.expires}
          helperText={errors.expires}
        />
      </Box>

      <Box>
        <Typography variant="subtitle2" sx={{ mb: 0 }}>Tags</Typography>
        <Autocomplete
          multiple
          options={tagOptions}
          freeSolo
          value={values.tagsList}
          onChange={(event, newValue) => onChange('tagsList', newValue || [])}
          renderInput={(params) => (
            <TextField {...params} variant="outlined" size="small" />
          )}
        />
      </Box>

      <Box>
        <Typography variant="subtitle2" sx={{ mb: 0 }}>Remarks</Typography>
        <TextField
          multiline
          rows={3}
          fullWidth
          variant="outlined"
          size="small"
          value={values.remarks}
          onChange={(e) => {
            onChange('remarks', e.target.value);
            onClearError('remarks');
          }}
          error={!!errors.remarks}
          helperText={errors.remarks}
        />
      </Box>
      </Stack>

      <Popover
        anchorEl={generatorAnchorEl}
        open={Boolean(generatorAnchorEl)}
        onClose={() => setGeneratorAnchorEl(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      >
        <Box sx={{ p: 2, width: 260 }}>
          <Box sx={{ display: 'flex', gap: 1, mb: 2, alignItems: 'center' }}>
            <TextField
              fullWidth
              size="small"
              value={generatedPassword}
              InputProps={{
                readOnly: true,
                sx: { fontSize: '0.875rem', fontFamily: 'monospace' }
              }}
            />
            <IconButton onClick={generatePassword} size="small">
              <RefreshIcon fontSize="small" />
            </IconButton>
          </Box>

          <Box sx={{ px: 1 }}>
            <Typography variant="caption" color="text.secondary" gutterBottom>Length: {genLength}</Typography>
            <Slider
              size="small"
              value={genLength}
              onChange={(e, v) => setGenLength(v)}
              min={4}
              max={64}
              sx={{ mb: 1 }}
            />
          </Box>

          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 0.5 }}>
            <FormControlLabel control={<Checkbox size="small" checked={genUppercase} onChange={(e) => setGenUppercase(e.target.checked)} />} label={<Typography variant="caption">Uppercase</Typography>} sx={{ m: 0 }} />
            <FormControlLabel control={<Checkbox size="small" checked={genLowercase} onChange={(e) => setGenLowercase(e.target.checked)} />} label={<Typography variant="caption">Lowercase</Typography>} sx={{ m: 0 }} />
            <FormControlLabel control={<Checkbox size="small" checked={genNumbers} onChange={(e) => setGenNumbers(e.target.checked)} />} label={<Typography variant="caption">Numbers</Typography>} sx={{ m: 0 }} />
            <FormControlLabel control={<Checkbox size="small" checked={genSpecial} onChange={(e) => setGenSpecial(e.target.checked)} />} label={<Typography variant="caption">Special</Typography>} sx={{ m: 0 }} />
          </Box>

          <Button fullWidth variant="contained" size="small" onClick={useGeneratedPassword} sx={{ mt: 2, textTransform: 'none' }}>
            Use Password
          </Button>
        </Box>
      </Popover>
    </>
  );
};

export default PasswordEntryFields;
