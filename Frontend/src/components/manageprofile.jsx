import React, { useState, useEffect } from 'react';
import Box from '@mui/material/Box';
import Paper from '@mui/material/Paper';
import Typography from '@mui/material/Typography';
import Avatar from '@mui/material/Avatar';
import Grid from '@mui/material/Grid';
import TextField from '@mui/material/TextField';
import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import Badge from '@mui/material/Badge';
import { useTheme } from '@mui/material/styles';
import useMediaQuery from '@mui/material/useMediaQuery';
import Fab from '@mui/material/Fab';
import Alert from '@mui/material/Alert';
import Chip from '@mui/material/Chip';
import Divider from '@mui/material/Divider';
import EditIcon from '@mui/icons-material/Edit';
import SaveIcon from '@mui/icons-material/Save';
import CloseIcon from '@mui/icons-material/Close';
import PhotoCamera from '@mui/icons-material/PhotoCamera';
import AccountCircleIcon from '@mui/icons-material/AccountCircle';
import EmailIcon from '@mui/icons-material/Email';
import PhoneIcon from '@mui/icons-material/Phone';
import PersonIcon from '@mui/icons-material/Person';
import WcIcon from '@mui/icons-material/Wc';
import LockIcon from '@mui/icons-material/Lock';
import { useAuth } from '../context/AuthContext';
import { getReadableErrorMessage } from '../utils/errorMessages';

const MAX_PROFILE_IMAGE_FILE_BYTES = 2 * 1024 * 1024;
const ALLOWED_PROFILE_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const rawApiUrl = import.meta.env.VITE_API_URL;
const API_URL = (typeof rawApiUrl === 'string' && rawApiUrl.trim()
  ? rawApiUrl.trim().replace(/\/+$/, '')
  : 'http://localhost:8000');

const resolveImageUrl = (rawImageUrl) => {
  if (typeof rawImageUrl !== 'string') return '';

  const trimmed = rawImageUrl.trim();
  if (!trimmed) return '';
  if (/^(https?:|data:|blob:)/i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('/')) return `${API_URL}${trimmed}`;
  return trimmed;
};

const ProfileField = ({
  isEditing,
  label,
  value,
  onChange,
  icon: Icon,
  width = 6,
  type = 'text',
  options,
  disabled,
  error,
  helperText
}) => (
  <Grid item xs={12} sm={width} sx={{ minWidth: 0 }}>
    {isEditing ? (
      options ? (
        <TextField
          fullWidth
          select
          size="small"
          label={label}
          value={value || ''}
          onChange={onChange}
          disabled={disabled}
          error={error}
          helperText={helperText}
          InputLabelProps={{ shrink: true }}
          SelectProps={{
            displayEmpty: true
          }}
          sx={{
            '& .MuiOutlinedInput-root': {
              borderRadius: 2,
              bgcolor: 'background.paper',
              minHeight: 40,
              transition: 'all 0.2s ease',
              '&:hover': {
                bgcolor: 'background.paper'
              },
              '&.Mui-focused': {
                bgcolor: 'background.paper',
                boxShadow: '0 0 0 3px rgba(25, 118, 210, 0.12)'
              }
            },
            '& .MuiSelect-select': {
              whiteSpace: 'nowrap',
              textOverflow: 'ellipsis',
              overflow: 'hidden'
            }
          }}
        >
          {label === 'Gender' && (
            <MenuItem value="" disabled>
              <Typography variant="body2" color="text.secondary">Select gender</Typography>
            </MenuItem>
          )}
          {options.map(opt => <MenuItem key={opt} value={opt}>{opt}</MenuItem>)}
        </TextField>
      ) : (
        <TextField
          fullWidth
          size="small"
          label={label}
          value={value}
          onChange={onChange}
          variant="outlined"
          type={type}
          disabled={disabled}
          error={error}
          helperText={helperText}
        />
      )
    ) : (
      <Box
        sx={{
          border: '1px solid',
          borderColor: 'divider',
          borderRadius: 2,
          p: 1.5,
          bgcolor: 'background.paper',
          overflow: 'hidden'
        }}
      >
        <Stack direction="row" alignItems="center" gap={1} sx={{ mb: 1, color: 'text.secondary' }}>
          <Icon sx={{ fontSize: 16 }} />
          <Typography variant="caption" sx={{ letterSpacing: 0.4, textTransform: 'uppercase' }}>{label}</Typography>
        </Stack>
        <Typography variant="body1" sx={{ fontWeight: 500, wordBreak: 'break-word' }}>
          {value || 'Not set'}
        </Typography>
      </Box>
    )}
  </Grid>
);

const Manageprofile = ({ onSave, initialData, disableEmail }) => {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('sm'));
  const { logout, getCurrentUser, apiClient, user, isLoaded: userLoaded } = useAuth();
  const [isEditing, setIsEditing] = useState(false);
  const [profile, setProfile] = useState({
    firstName: '',
    lastName: '',
    gender: '',
    email: '',
    mobile: '',
    imageUrl: '',
  });
  const [tempProfile, setTempProfile] = useState(profile);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [pendingImageFile, setPendingImageFile] = useState(null);
  const [pendingImagePreviewUrl, setPendingImagePreviewUrl] = useState('');

  useEffect(() => {
    return () => {
      if (pendingImagePreviewUrl) {
        URL.revokeObjectURL(pendingImagePreviewUrl);
      }
    };
  }, [pendingImagePreviewUrl]);

  useEffect(() => {
    if (!userLoaded) return;

    if (initialData) {
      const userData = {
        firstName: initialData.firstname ?? '',
        lastName: initialData.lastname ?? '',
        gender: initialData.gender ?? '',
        email: initialData.email ?? '',
        mobile: initialData.mobile ?? '',
        imageUrl: resolveImageUrl(initialData.imageUrl),
      };
      setProfile(userData);
      setTempProfile(userData);
    } else if (user) {
      const userData = {
        firstName: user.firstName || '',
        lastName: user.lastName || '',
        gender: '',
        email: user.email || '',
        mobile: user.phone || '',
        imageUrl: resolveImageUrl(user.imageUrl),
      };
      setProfile(userData);
      setTempProfile(userData);
    }
  }, [
    userLoaded,
    initialData?.firstname,
    initialData?.lastname,
    initialData?.email,
    initialData?.mobile,
    initialData?.imageUrl,
    user?.firstName,
    user?.lastName,
    user?.email,
    user?.phone,
    user?.imageUrl
  ]);

  const handleSave = async () => {
    if (isSubmitting) return;
    setFormError('');

    if (!tempProfile.firstName.trim()) {
      setErrors({ firstName: 'First Name is required' });
      return;
    }
    if (!tempProfile.lastName.trim()) {
      setErrors({ lastName: 'Last Name is required' });
      return;
    }
    if (tempProfile.lastName.includes(' ')) {
      setErrors({ lastName: 'Last Name cannot contain spaces' });
      return;
    }
    if (tempProfile.mobile) {
      if (tempProfile.mobile.includes(' ')) {
        setErrors({ mobile: 'Mobile Number cannot contain spaces' });
        return;
      }
      if (!/^\+?\d{10,15}$/.test(tempProfile.mobile)) {
        setErrors({ mobile: 'Mobile Number must be valid (10-15 digits)' });
        return;
      }
    }

    setIsSubmitting(true);
    try {
      let nextProfile = { ...tempProfile };

      if (pendingImageFile) {
        const formData = new FormData();
        formData.append('profileImage', pendingImageFile);

        const imageResponse = await apiClient.post('/api/user/profile-image', formData);

        const uploadedImageUrl = resolveImageUrl(imageResponse?.data?.data?.imageUrl || '');
        nextProfile = { ...nextProfile, imageUrl: uploadedImageUrl };
      }

      if (typeof onSave === 'function') {
        await onSave({
          firstName: nextProfile.firstName,
          lastName: nextProfile.lastName,
          gender: nextProfile.gender,
          email: nextProfile.email,
          mobile: nextProfile.mobile
        });
      }
      setProfile(nextProfile);
      setTempProfile(nextProfile);
      setPendingImageFile(null);
      if (pendingImagePreviewUrl) {
        URL.revokeObjectURL(pendingImagePreviewUrl);
        setPendingImagePreviewUrl('');
      }
      await getCurrentUser();
      setIsEditing(false);
      setErrors({});
    } catch (error) {
      setFormError(getReadableErrorMessage(error, 'Failed to update profile'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleFileChange = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setFormError('');

    if (!ALLOWED_PROFILE_IMAGE_TYPES.has(String(file.type || '').toLowerCase())) {
      setFormError('Unsupported image format. Use JPG, PNG, WEBP, or GIF.');
      return;
    }

    if (file.size > MAX_PROFILE_IMAGE_FILE_BYTES) {
      setFormError('Image is too large. Max size is 2 MB.');
      return;
    }

    if (pendingImagePreviewUrl) {
      URL.revokeObjectURL(pendingImagePreviewUrl);
    }

    const previewUrl = URL.createObjectURL(file);
    setPendingImageFile(file);
    setPendingImagePreviewUrl(previewUrl);
    setTempProfile((prev) => ({ ...prev, imageUrl: previewUrl }));
  };

  const handleChange = (prop) => (event) => {
    setTempProfile({ ...tempProfile, [prop]: event.target.value });
    if (errors[prop]) {
      setErrors((prev) => ({ ...prev, [prop]: null }));
    }
    if (formError) {
      setFormError('');
    }
  };

  const fullName = [profile.firstName, profile.lastName].filter(Boolean).join(' ').trim() || 'Vault User';
  const initials = `${profile.firstName?.[0] || ''}${profile.lastName?.[0] || ''}`.toUpperCase() || 'VU';
  const displayedImageUrl = (isEditing ? (pendingImagePreviewUrl || tempProfile.imageUrl) : profile.imageUrl) || user?.imageUrl || undefined;

  const handleCancelEdit = () => {
    if (pendingImagePreviewUrl) {
      URL.revokeObjectURL(pendingImagePreviewUrl);
    }
    setPendingImageFile(null);
    setPendingImagePreviewUrl('');
    setTempProfile(profile);
    setErrors({});
    setFormError('');
    setIsEditing(false);
  };

  return (
    <Box
      sx={{
        p: { xs: 2, md: 3 },
        minHeight: '100vh',
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'flex-start',
        background:
          theme.palette.mode === 'light'
            ? 'linear-gradient(165deg, #eaf6ff 0%, #f8fbff 45%, #ffffff 100%)'
            : 'linear-gradient(165deg, #111a28 0%, #0f1522 50%, #151f2d 100%)'
      }}
    >
      <Paper
        elevation={0}
        sx={{
          p: { xs: 2, md: 4 },
          maxWidth: 980,
          width: '100%',
          borderRadius: 4,
          border: '1px solid',
          borderColor: 'divider',
          bgcolor: theme.palette.mode === 'light' ? 'rgba(255,255,255,0.86)' : 'rgba(19,28,40,0.78)',
          backdropFilter: 'blur(8px)',
          boxShadow: theme.palette.mode === 'light' ? '0 20px 60px rgba(17, 38, 62, 0.12)' : '0 20px 60px rgba(0,0,0,0.35)'
        }}
      >
        <Box
          sx={{
            p: { xs: 2, md: 3 },
            mb: 0,
            borderRadius: 3,
            border: '1px solid',
            borderColor: 'divider',
            borderBottom: 'none',
            borderBottomLeftRadius: 0,
            borderBottomRightRadius: 0,
            background:
              theme.palette.mode === 'light'
                ? 'linear-gradient(120deg, rgba(33,150,243,0.12), rgba(76,175,80,0.08))'
                : 'linear-gradient(120deg, rgba(33,150,243,0.2), rgba(76,175,80,0.14))'
          }}
        >
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            alignItems={{ xs: 'flex-start', sm: 'center' }}
            justifyContent="space-between"
            spacing={2}
          >
            <Stack
              direction={{ xs: 'column', sm: 'row' }}
              spacing={2}
              alignItems={{ xs: 'flex-start', sm: 'center' }}
              sx={{ width: '100%' }}
            >
              <Badge
                overlap="circular"
                anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
                badgeContent={
                  isEditing ? (
                    <IconButton
                      color="primary"
                      aria-label="upload picture"
                      component="label"
                      disabled={isSubmitting}
                      sx={{
                        bgcolor: 'background.paper',
                        boxShadow: 2,
                        width: { xs: 44, sm: 38 },
                        height: { xs: 44, sm: 38 },
                        '&:hover': { bgcolor: 'background.paper' }
                      }}
                    >
                      <input hidden accept="image/*" type="file" onChange={handleFileChange} />
                      <PhotoCamera fontSize="small" />
                    </IconButton>
                  ) : null
                }
              >
                <Avatar
                  src={displayedImageUrl}
                  sx={{
                    width: { xs: 72, md: 86 },
                    height: { xs: 72, md: 86 },
                    fontSize: 30,
                    fontWeight: 600,
                    color: 'white',
                    background: 'linear-gradient(135deg, #2a73d9, #1e4fa8)',
                    boxShadow: '0 12px 28px rgba(30,79,168,0.3)'
                  }}
                >
                  {initials || <AccountCircleIcon sx={{ fontSize: 50 }} />}
                </Avatar>
              </Badge>

              <Box sx={{ minWidth: 0 }}>
                <Typography variant={isMobile ? 'h5' : 'h4'} sx={{ fontWeight: 600, lineHeight: 1.1 }}>
                  {isEditing ? 'Edit Profile' : fullName}
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                  {profile.email || 'No email available'}
                </Typography>
                <Stack direction="row" spacing={1} sx={{ mt: 1.5, flexWrap: 'wrap', rowGap: 0.75 }}>
                  <Chip label={isEditing ? 'Editing' : 'Account'} color={isEditing ? 'warning' : 'primary'} size="small" />
                  <Chip label={profile.gender || 'Unspecified'} variant="outlined" size="small" />
                </Stack>
              </Box>
            </Stack>

            {!isEditing && (
              <Stack
                direction="row"
                spacing={1.5}
                sx={{
                  display: { xs: 'none', sm: 'flex' },
                  width: { xs: '100%', md: 'auto' },
                  flexWrap: { xs: 'wrap', sm: 'nowrap' },
                  justifyContent: { xs: 'flex-start', md: 'flex-end' }
                }}
              >
                <Button
                  variant="outlined"
                  color="inherit"
                  startIcon={<LockIcon />}
                  onClick={() => logout()}
                  sx={{
                    borderRadius: 2,
                    textTransform: 'none',
                    px: 2.25,
                    minHeight: 48,
                    minWidth: { xs: 132, md: 126 },
                    whiteSpace: 'nowrap',
                    fontWeight: 500,
                    flex: { xs: 1, md: 'unset' }
                  }}
                >
                  Sign Out
                </Button>
                <Button
                  variant="contained"
                  startIcon={<EditIcon />}
                  onClick={() => { setTempProfile(profile); setIsEditing(true); }}
                  sx={{
                    borderRadius: 2,
                    textTransform: 'none',
                    px: 2.5,
                    minHeight: 48,
                    minWidth: { xs: 112, md: 108 },
                    whiteSpace: 'nowrap',
                    fontWeight: 500,
                    boxShadow: '0 6px 16px rgba(25, 118, 210, 0.25)',
                    flex: { xs: 1, md: 'unset' }
                  }}
                >
                  Edit
                </Button>
              </Stack>
            )}
          </Stack>
        </Box>

        <Paper
          elevation={0}
          sx={{
            p: { xs: 2, md: 3 },
            borderRadius: 3,
            borderTopLeftRadius: 0,
            borderTopRightRadius: 0,
            border: '1px solid',
            borderColor: 'divider',
            borderTop: 'none',
            bgcolor: 'background.paper'
          }}
        >
          <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 2 }}>
            <Typography variant="h6" sx={{ fontWeight: 500 }}>Personal Information</Typography>
            <Typography variant="caption" color="text.secondary">Keep your account details up to date</Typography>
          </Stack>

          <Divider sx={{ mb: 2 }} />

          {formError && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {formError}
            </Alert>
          )}

          <Grid container spacing={{ xs: 1.5, sm: 2.5 }}>
            <ProfileField
              isEditing={isEditing}
              label="First Name"
              value={isEditing ? tempProfile.firstName : profile.firstName}
              onChange={handleChange('firstName')}
              icon={PersonIcon}
              error={!!errors.firstName}
              helperText={errors.firstName}
            />
            <ProfileField
              isEditing={isEditing}
              label="Last Name"
              value={isEditing ? tempProfile.lastName : profile.lastName}
              onChange={handleChange('lastName')}
              icon={PersonIcon}
              error={!!errors.lastName}
              helperText={errors.lastName}
            />
            <ProfileField
              isEditing={isEditing}
              label="Gender"
              value={isEditing ? tempProfile.gender : profile.gender}
              onChange={handleChange('gender')}
              icon={WcIcon}
              options={['Male', 'Female', 'Other']}
            />
            <ProfileField
              isEditing={isEditing}
              label="Email Address"
              value={isEditing ? tempProfile.email : profile.email}
              onChange={handleChange('email')}
              icon={EmailIcon}
              type="email"
              disabled={disableEmail}
            />
            <ProfileField
              isEditing={isEditing}
              label="Mobile Number"
              value={isEditing ? tempProfile.mobile : profile.mobile}
              onChange={handleChange('mobile')}
              icon={PhoneIcon}
              error={!!errors.mobile}
              helperText={errors.mobile}
            />
          </Grid>

          {isEditing && (
            <Box sx={{ mt: 3.5, display: 'flex', justifyContent: 'flex-end', gap: 1.5, flexDirection: { xs: 'column', sm: 'row' } }}>
              <Button
                variant="outlined"
                color="inherit"
                onClick={handleCancelEdit}
                startIcon={<CloseIcon />}
                disabled={isSubmitting}
                fullWidth={isMobile}
              >
                Cancel
              </Button>
              <Button
                variant="contained"
                color="primary"
                onClick={handleSave}
                startIcon={<SaveIcon />}
                disabled={isSubmitting}
                sx={{ px: 4 }}
                fullWidth={isMobile}
              >
                {isSubmitting ? 'Saving...' : 'Save Changes'}
              </Button>
            </Box>
          )}
        </Paper>
      </Paper>

      {!isEditing && (
        <Fab
          color="primary"
          aria-label="edit"
          sx={{ position: 'fixed', bottom: 24, right: 24, display: { xs: 'flex', sm: 'none' } }}
          onClick={() => { setTempProfile(profile); setIsEditing(true); }}
        >
          <EditIcon />
        </Fab>
      )}
    </Box>
  );
};

export default Manageprofile;