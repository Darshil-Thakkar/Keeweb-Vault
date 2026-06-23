import React, { useState, useEffect, useRef, useCallback } from 'react';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import TextField from '@mui/material/TextField';
import Button from '@mui/material/Button';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import Alert from '@mui/material/Alert';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import IconButton from '@mui/material/IconButton';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import Popover from '@mui/material/Popover';
import Tooltip from '@mui/material/Tooltip';
import Stack from '@mui/material/Stack';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/Delete';
import TextFieldsIcon from '@mui/icons-material/TextFields';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import ImageOutlinedIcon from '@mui/icons-material/ImageOutlined';
import RefreshIcon from '@mui/icons-material/Refresh';
import CircleIcon from '@mui/icons-material/Circle';
import CircularProgress from '@mui/material/CircularProgress';
import useMediaQuery from '@mui/material/useMediaQuery';
import { useTheme } from '@mui/material/styles';
import { useAuth } from '../context/AuthContext';
import { usePasswords } from '../context/usePasswords';
import { useFolders } from '../context/FolderContext';
import { useTags } from '../context/TagContext';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { availableIcons as icons, getIcon } from '../utils/iconUtils';
import { getReadableErrorMessage } from '../utils/errorMessages';
import { parseTotpInput, generateLocalTotpCode } from '../utils/totp';
import PasswordEntryFields, { validatePasswordEntryFields } from './passwordentryfields';

const colors = ['#ffffff', '#f44336', '#4caf50', '#2196f3', '#ff9800'];
const MAX_ATTACHMENT_SIZE_BYTES = 1024 * 1024;
const MAX_ATTACHMENT_SIZE_LABEL = '1 MB';

const normalizeTagValue = (tag) => {
  if (typeof tag === 'string') return tag.trim();
  if (tag && typeof tag === 'object') {
    return (tag.title || tag.name || '').trim();
  }
  return '';
};

const normalizeTagsArray = (tags = []) => {
  return [...new Set(tags.map(normalizeTagValue).filter(Boolean))];
};

const formatTotpCodeForDisplay = (rawCode) => {
  const digits = String(rawCode || '').replace(/\D/g, '');
  if (!digits) return '------';
  const normalized = digits.slice(-6).padStart(6, '0');
  return `${normalized.slice(0, 3)} ${normalized.slice(3)}`;
};

const fileToBase64 = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => {
    const raw = String(reader.result || '');
    const commaIndex = raw.indexOf(',');
    resolve(commaIndex >= 0 ? raw.slice(commaIndex + 1) : raw);
  };
  reader.onerror = () => reject(new Error('Failed to read file as base64'));
  reader.readAsDataURL(file);
});

const readFileAsText = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result || ''));
  reader.onerror = () => reject(new Error('Failed to read TOTP file'));
  reader.readAsText(file);
});

const isLikelyTextTotpFile = (file) => {
  if (!file) return false;
  const type = String(file.type || '').toLowerCase();
  const name = String(file.name || '').toLowerCase();
  return type.startsWith('text/') || /\.(txt|json|csv|xml|yaml|yml|log|md)$/i.test(name);
};

const PasswordForm = ({
  open,
  handleClose,
  initialData,
  onSuccess,
  onSave,
  onSaveStrategy = 'legacy',
  tags,
  folders,
  createFolderPath = '/api/folder/create',
  totpParsePath = '/api/password/totp/parse',
  uploadAttachmentBase64PathBuilder = (id) => `/api/password/upload-base64/${id}`,
  deleteAttachmentPathBuilder = (id, attachmentId) => `/api/password/attachment/${id}/${attachmentId}`,
  updatePasswordPathBuilder = (id) => `/api/password/update/${id}`
}) => {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('sm'));
  const { apiClient } = useAuth();
  const { passwords: existingPasswords, createPassword, updatePassword } = usePasswords() || {};
  const { folders: contextFolders } = useFolders() || {};
  const { tags: contextTags } = useTags() || {};
  const isOnline = useNetworkStatus();
  const [selectedIcon, setSelectedIcon] = useState('lock');
  const [anchorEl, setAnchorEl] = useState(null);
  const [customFields, setCustomFields] = useState([]);
  const [colorAnchorEl, setColorAnchorEl] = useState(null);
  const [menuAnchorEl, setMenuAnchorEl] = useState(null);
  const [password, setPassword] = useState('');
  const [overallProgress, setOverallProgress] = useState(null);
  const [logoColor, setLogoColor] = useState('#2196f3');
  const [title, setTitle] = useState('');
  const [username, setUsername] = useState('');
  const [folder, setFolder] = useState('');
  const [url, setUrl] = useState('');
  const [expires, setExpires] = useState('');
  const [tagsList, setTagsList] = useState([]);
  const [remarks, setRemarks] = useState('');
  const [totp, setTotp] = useState('');
  const [errors, setErrors] = useState({});
  const [folderOptions, setFolderOptions] = useState([]);
  const [tagOptions, setTagOptions] = useState([]);
  const [allFolders, setAllFolders] = useState([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const isSubmittingRef = useRef(false);
  const [submitError, setSubmitError] = useState('');
  const [savedId, setSavedId] = useState(null);
  const [attachmentsToDelete, setAttachmentsToDelete] = useState([]);
  const prevOpen = useRef(false);
  const [isTotpDragOver, setIsTotpDragOver] = useState(false);
  const [isTotpFromFile, setIsTotpFromFile] = useState(false);
  const [totpPreviewCode, setTotpPreviewCode] = useState('');
  const [totpPreviewTimer, setTotpPreviewTimer] = useState(0);
  const [totpPreviewError, setTotpPreviewError] = useState('');
  const hasTotpSource = Boolean(String(totp || '').trim());
  const initialPasswordId = initialData?._id || initialData?.id || null;
  const isEditMode = Boolean(initialPasswordId);

  useEffect(() => { // This useEffect is responsible for initializing form data when the dialog opens
    if (open && !prevOpen.current) {
      setIsSubmitting(false);
      isSubmittingRef.current = false;
      setSelectedIcon(initialData?.icon || 'lock');
      setCustomFields(initialData?.customFields || []);
      setLogoColor(initialData?.color || '#2196f3');
      setTitle(initialData?.title || '');
      setUsername(initialData?.username || '');
      setFolder(typeof initialData?.folder === 'object' ? initialData.folder?.title || '' : initialData?.folder || '');
      setUrl(initialData?.url || '');
      setExpires(initialData?.expires ? initialData.expires.split('T')[0] : '');
      setTagsList(normalizeTagsArray(initialData?.tags || []));
      setRemarks(initialData?.remarks || '');
      setErrors({});
      setSubmitError('');
      setAttachmentsToDelete([]);
      setSavedId(initialData?._id || initialData?.id || null);

      const fetchData = async () => {
        if (initialData) {
          setSavedId(initialData?._id || initialData?.id || null);
          // Password data from PasswordContext is already decrypted
          setPassword(initialData.password || '');
          const existingTotp = initialData.totpSecret || '';
          setTotp(existingTotp);
          setIsTotpFromFile(Boolean(String(existingTotp).trim()));
        } else {
          setPassword('');
          setTotp('');
          setIsTotpFromFile(false);
        }

        let localFolders = [];
        let localTags = [];

        if (folders) {
          localFolders = folders;
        } else if (contextFolders) {
          localFolders = contextFolders;
        }

        if (tags) {
          localTags = tags;
        } else if (contextTags) {
          localTags = contextTags;
        }

        if (localFolders.length > 0) {
          setAllFolders(localFolders);
          const folderMap = new Map(localFolders.map(f => [f._id || f.id, f]));
          const getPath = (folder) => {
            const path = [folder.title];
            let current = folder;
            while (current.parentId) {
              current = folderMap.get(current.parentId);
              if (!current) break;
              path.unshift(current.title);
            }
            return path.join('/');
          };
          setFolderOptions(localFolders.map(f => getPath(f)).sort());

          // Resolve initial folder value from id/object into a readable path.
          const folderRef = initialData?.folder;
          const folderId =
            typeof folderRef === 'string'
              ? folderRef
              : (folderRef?._id || folderRef?.id || null);

          if (folderRef && typeof folderRef === 'object' && folderRef.title) {
            setFolder(folderRef.title);
          } else if (folderId) {
            const matchedFolder = folderMap.get(folderId);
            if (matchedFolder) {
              setFolder(getPath(matchedFolder));
            }
          }
        }
        if (localTags.length > 0) {
          setTagOptions(localTags.map(t => t.title || t).sort());
        }

      };
      fetchData();
    }
    prevOpen.current = open;
  }, [open, initialData, apiClient, tags, folders]);

  const handleAddCustomField = (type) => {
    let newField;
    if (type === 'file') {
      newField = { label: 'Attachment', value: '', type: 'file' };
    } else {
      let counter = 1;
      while (customFields.some(f => f.label === `New Field ${counter}`)) {
        counter++;
      }
      newField = { label: `New Field ${counter}`, value: '', type: 'text' };
    }
    
    setCustomFields([...customFields, newField]);
    setMenuAnchorEl(null);
  };

  const handleFieldChange = (index, prop, value) => {
    const updatedFields = [...customFields];

    if (
      prop === 'value' &&
      updatedFields[index]?.type === 'file' &&
      value instanceof File &&
      value.size > MAX_ATTACHMENT_SIZE_BYTES
    ) {
      setErrors((prev) => ({
        ...prev,
        [`customFieldValue_${index}`]: `File size must be ${MAX_ATTACHMENT_SIZE_LABEL} or less`
      }));
      return;
    }

    updatedFields[index][prop] = value;
    setCustomFields(updatedFields);

    const errorKey = prop === 'label' ? `customFieldLabel_${index}` : `customFieldValue_${index}`;
    if (errors[errorKey]) {
      setErrors((prev) => {
        const newErrors = { ...prev };
        delete newErrors[errorKey];
        return newErrors;
      });
    }
  };

  const handleDeleteField = (index) => {
    const field = customFields[index];
    if (field.type === 'file' && field.value?.attachmentId) {
      setAttachmentsToDelete(prev => [...prev, field.value.attachmentId]);
    }
    setCustomFields(customFields.filter((_, i) => i !== index));
  };

  const handleTotpFileSelect = async (file) => {
    if (!file) return;

    if (hasTotpSource) {
      setErrors((prev) => ({ ...prev, totp: 'Only one TOTP file is allowed. Remove current TOTP first.' }));
      return;
    }

    if (file.size > MAX_ATTACHMENT_SIZE_BYTES) {
      setErrors((prev) => ({ ...prev, totp: `TOTP file size must be ${MAX_ATTACHMENT_SIZE_LABEL} or less` }));
      return;
    }

    try {
      let nextTotpValue = '';
      if (isLikelyTextTotpFile(file)) {
        const rawText = (await readFileAsText(file)).trim();
        const parseResponse = await apiClient.post(totpParsePath, { totpInput: rawText });
        const parsed = parseResponse?.data?.data;
        nextTotpValue = parsed?.otpauthUrl || parsed?.secret || '';
      } else {
        const formData = new FormData();
        formData.append('file', file);
        const parseResponse = await apiClient.post(totpParsePath, formData, {
          headers: { 'Content-Type': 'multipart/form-data' }
        });
        const parsed = parseResponse?.data?.data;
        nextTotpValue = parsed?.otpauthUrl || parsed?.secret || '';
      }

      if (!nextTotpValue) {
        setErrors((prev) => ({ ...prev, totp: 'Could not extract TOTP secret from uploaded file/image' }));
        return;
      }

      setTotp(nextTotpValue);
      setIsTotpFromFile(true);
      setErrors((prev) => {
        const next = { ...prev };
        delete next.totp;
        return next;
      });
    } catch (error) {
      console.error('Failed to load TOTP file:', error);
      setErrors((prev) => ({ ...prev, totp: getReadableErrorMessage(error, 'Failed to parse TOTP file/image') }));
    }
  };

  const refreshTotpPreview = useCallback(async () => {
    if (!isTotpFromFile || !hasTotpSource) {
      setTotpPreviewCode('');
      setTotpPreviewTimer(0);
      setTotpPreviewError('');
      return;
    }

    try {
      const parsed = parseTotpInput(totp);
      if (!parsed || parsed.unsupported) {
        setTotpPreviewCode('');
        setTotpPreviewTimer(0);
        setTotpPreviewError('Unable to generate code from imported TOTP source');
        return;
      }

      const { otp, secondsRemaining } = await generateLocalTotpCode(parsed);
      setTotpPreviewCode(otp);
      setTotpPreviewTimer(secondsRemaining);
      setTotpPreviewError('');
    } catch {
      setTotpPreviewCode('');
      setTotpPreviewTimer(0);
      setTotpPreviewError('Unable to generate code from imported TOTP source');
    }
  }, [isTotpFromFile, hasTotpSource, totp]);

  useEffect(() => {
    refreshTotpPreview();
  }, [refreshTotpPreview]);

  useEffect(() => {
    let interval;
    if (totpPreviewTimer > 0) {
      interval = setInterval(() => {
        setTotpPreviewTimer((prev) => prev - 1);
      }, 1000);
    } else if (isTotpFromFile && totpPreviewCode) {
      refreshTotpPreview();
    }

    return () => {
      if (interval) clearInterval(interval);
    };
  }, [totpPreviewTimer, totpPreviewCode, isTotpFromFile, refreshTotpPreview]);

  const handleDialogClose = (event, reason) => {
    if (isSubmitting) {
      return;
    }
    handleClose();
  };

  const handleSave = async (e, keepOpen = false) => {
    if (!isOnline) {
      setSubmitError('You are offline. Connect to the internet to save changes.');
      return;
    }
    if (isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    setIsSubmitting(true);
    setSubmitError('');

    const newErrors = validatePasswordEntryFields({
      title,
      username,
      password,
      url,
      expires,
      remarks
    });
    if (totp && String(totp).trim()) {
      const parsedTotp = parseTotpInput(totp);
      if (!parsedTotp || parsedTotp.unsupported) {
        newErrors.totp = 'Enter a valid base32 secret or otpauth URL';
      }
    }
    customFields.forEach((field, index) => {
      if (field.type !== 'file') {
        if (!field.label) {
          newErrors[`customFieldLabel_${index}`] = 'Label is required';
        } else if (!field.label.trim()) {
          newErrors[`customFieldLabel_${index}`] = 'Label cannot be only spaces';
        }
      }
      if (!field.value) {
        if (field.type === 'file') {
          newErrors[`customFieldValue_${index}`] = 'File is required';
        } else {
          newErrors[`customFieldValue_${index}`] = 'Value is required';
        }
      } else if (field.type === 'file' && field.value instanceof File && field.value.size > MAX_ATTACHMENT_SIZE_BYTES) {
        newErrors[`customFieldValue_${index}`] = `File size must be ${MAX_ATTACHMENT_SIZE_LABEL} or less`;
      } else if (field.type !== 'file' && typeof field.value === 'string' && !field.value.trim()) {
        newErrors[`customFieldValue_${index}`] = 'Value cannot be only spaces';
      }
    });
    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      setIsSubmitting(false);
      isSubmittingRef.current = false;
      return;
    }

    try {
      const trimmedFolder = folder ? folder.trim() : '';
      let folderIdToSave = null;
      const normalizedTags = normalizeTagsArray(tagsList);
      const newTags = normalizedTags.filter(tag => !tagOptions.includes(tag));

      if (newTags.length > 0) {
        await Promise.all(newTags.map(tag => 
          apiClient.post('/api/tag/create', { title: tag, color: '#ff9800' })
            .catch(e => console.error('Error creating tag:', e))
        ));
      }

      if (trimmedFolder) {
        const objectIdRegex = /^[a-f\d]{24}$/i;

        // If folder is already an ObjectId, keep it and skip path/folder creation logic.
        if (objectIdRegex.test(trimmedFolder)) {
          const existingById = allFolders.find(f => (f._id || f.id) === trimmedFolder);
          folderIdToSave = existingById ? (existingById._id || existingById.id) : trimmedFolder;
        } else {
        const parts = trimmedFolder.split('/').map(p => p.trim()).filter(p => p);
        let currentParentId = null;
        const localFolders = [...allFolders];

        for (const part of parts) {
          const existing = localFolders.find(f => 
            f.title === part && 
            (f.parentId === currentParentId || (!f.parentId && !currentParentId))
          );

          if (existing) {
            currentParentId = existing._id;
          } else {
            try {
              const res = await apiClient.post(createFolderPath, { title: part, parentId: currentParentId });
              if (res.data.success) {
                currentParentId = res.data.data._id;
                localFolders.push(res.data.data);
              }
            } catch (e) {
              console.error('Error creating folder part:', e);
            }
          }
        }
        folderIdToSave = currentParentId;
        }
      }

      const payloadCustomFields = customFields.map(field => {
        if (field.type === 'file' && field.value instanceof File) {
          return { ...field, value: { name: field.value.name, size: field.value.size, type: field.value.type } };
        }
        return field;
      });

      const passwordData = {
        title,
        username,
        password,
        totpSecret: totp,
        url,
        remarks,
        folder: folderIdToSave,
        tags: normalizedTags,
        expires,
        customFields: payloadCustomFields,
        icon: selectedIcon,
        color: logoColor,
        version: initialData?.version
      };

      let savedPasswordId = null;
      let responseData = null;

      try {
        if (typeof onSave === 'function' && onSaveStrategy === 'modern') {
          const mode = savedId && String(initialPasswordId) === String(savedId) ? 'edit' : 'create';
          const result = await onSave({ mode, id: savedId, data: passwordData });
          responseData = result;
          if (result && result.success) {
            savedPasswordId = result?.data?._id || result?.passwordId || savedId;
            if (savedPasswordId) {
              setSavedId(savedPasswordId);
            }
          } else {
            setSubmitError(result?.message || 'Failed to save password');
            setIsSubmitting(false);
            isSubmittingRef.current = false;
            return;
          }
        } else {
          if (savedId && String(initialPasswordId) === String(savedId) && typeof onSave === 'function') {
            // Backward-compatible edit callback: onSave(id, updateData)
            const result = await onSave(savedId, passwordData);
            responseData = result;
            if (result && result.success) {
              savedPasswordId = savedId;
            } else {
              setSubmitError(result?.message || 'Update failed');
              setIsSubmitting(false);
              isSubmittingRef.current = false;
              return;
            }
          } else if (savedId && String(initialPasswordId) === String(savedId)) {
            // Update existing password using PasswordContext
            const result = await updatePassword(savedId, passwordData);
            responseData = result;
            if (result && result.success) {
              savedPasswordId = savedId;
            } else {
              setSubmitError(result?.message || 'Update failed');
              setIsSubmitting(false);
              isSubmittingRef.current = false;
              return;
            }
          } else {
            // Create new password using PasswordContext
            const result = await createPassword(passwordData);
            responseData = result;
            if (result && result.success) {
              savedPasswordId = result.data._id;
              setSavedId(savedPasswordId);
            } else {
              console.error('Failed to save:', result?.message);
              setSubmitError(result?.message || 'Failed to save password');
              setIsSubmitting(false);
              isSubmittingRef.current = false;
              return;
            }
          }
        }
      } catch (error) {
        console.error('Error saving password:', error);
        setSubmitError(getReadableErrorMessage(error, 'Failed to save password'));
        setIsSubmitting(false);
        isSubmittingRef.current = false;
        return;
      }

      if (savedPasswordId) {
        if (attachmentsToDelete.length > 0) {
          const deleteResults = await Promise.all(attachmentsToDelete.map(attId => 
            apiClient.delete(deleteAttachmentPathBuilder(savedPasswordId, attId))
              .then(r => r.data)
              .catch(e => {
                console.error('Error deleting attachment:', e);
                return null;
              })
          ));
          const lastResult = deleteResults.filter(r => r && r.success).pop();
          if (lastResult) responseData = lastResult;
          setAttachmentsToDelete([]);
        }

        const filesToUpload = customFields
          .map((field, index) => ({ field, index, fileName: field.value?.name }))
          .filter(item => item.field.type === 'file' && item.field.value instanceof File);

        if (filesToUpload.length > 0) {
          const progressMap = {};
          filesToUpload.forEach(({ index }) => {
            progressMap[index] = 0;
          });
          setOverallProgress(0);

          const uploadResults = await Promise.all(filesToUpload.map(async ({ field, index, fileName }) => {
            return (async () => {
              progressMap[index] = 10;
              setOverallProgress(Math.round(Object.values(progressMap).reduce((a, b) => a + b, 0) / filesToUpload.length));

              const dataBase64 = await fileToBase64(field.value);

              progressMap[index] = 60;
              setOverallProgress(Math.round(Object.values(progressMap).reduce((a, b) => a + b, 0) / filesToUpload.length));

              const res = await apiClient.post(uploadAttachmentBase64PathBuilder(savedPasswordId), {
                filename: field.value.name,
                mimetype: field.value.type,
                size: field.value.size,
                dataBase64
              });

              const data = res?.data || {};
              if (!data.success || !data.attachmentId) {
                throw new Error(data.message || 'Upload failed');
              }

              progressMap[index] = 100;
              setOverallProgress(Math.round(Object.values(progressMap).reduce((a, b) => a + b, 0) / filesToUpload.length));

              return { index, attachmentId: data.attachmentId, fileName };
            })().catch(err => {
              console.error("File upload failed", err);
              return null;
            });
          }));

          setOverallProgress(null);
          const successfulUploads = uploadResults.filter(r => r !== null);

          if (successfulUploads.length > 0) {
            const finalCustomFields = [...payloadCustomFields];
            successfulUploads.forEach(({ index, attachmentId }) => {
              finalCustomFields[index] = {
                ...finalCustomFields[index],
                value: { attachmentId }
              };
            });

            const finalRes = await apiClient.patch(updatePasswordPathBuilder(savedPasswordId), { customFields: finalCustomFields });
            const finalData = finalRes.data;
            if (finalData.success) {
              responseData = finalData;
            }

            if (keepOpen) {
              setCustomFields(prev => {
                const next = [...prev];
                successfulUploads.forEach(({ index, attachmentId, fileName }) => {
                  next[index] = { ...next[index], value: { attachmentId, name: fileName } };
                });
                return next;
              });
            }
          }
        }

        if (!keepOpen) {
          handleClose();
          if (onSuccess) onSuccess(responseData?.data || responseData);
        } else {
          setIsSubmitting(false);
          isSubmittingRef.current = false;
        }
      }
    } catch (error) {
      console.error('Error saving password:', error);
      setSubmitError('An error occurred while saving.');
      setIsSubmitting(false);
      isSubmittingRef.current = false;
    }
  };

  return (
    <Dialog 
      open={open} 
      onClose={handleDialogClose}
      fullWidth
      maxWidth="sm"
      fullScreen={isMobile}
      key={initialPasswordId || 'new'}
    >
      <DialogTitle sx={{ bgcolor: 'primary.main', color: 'primary.contrastText', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        {isEditMode ? 'Edit Password' : 'Add Password'}
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Tooltip title="Select Color">
            <IconButton onClick={(e) => setColorAnchorEl(e.currentTarget)} size="small" sx={{ bgcolor: 'rgba(255,255,255,0.1)', '&:hover': { bgcolor: 'rgba(255,255,255,0.2)' } }}>
              <CircleIcon sx={{ color: logoColor, border: '2px solid #fff', borderRadius: '50%' }} />
            </IconButton>
          </Tooltip>
          <IconButton onClick={(e) => setAnchorEl(e.currentTarget)} sx={{ color: 'inherit' }}>
            {icons.find(i => i.id === selectedIcon)?.component || getIcon('lock')}
          </IconButton>
        </Box>
      </DialogTitle>
      <Popover
        anchorEl={anchorEl}
        open={Boolean(anchorEl)}
        onClose={() => setAnchorEl(null)}
        anchorOrigin={{
          vertical: 'bottom',
          horizontal: 'right',
        }}
        transformOrigin={{
          vertical: 'top',
          horizontal: 'right',
        }}
        PaperProps={{
          elevation: 0,
          sx: {
            overflow: 'visible',
            filter: 'drop-shadow(0px 2px 8px rgba(0,0,0,0.32))',
            mt: 1.5,
            '&:before': {
              content: '""',
              display: 'block',
              position: 'absolute',
              top: 0,
              right: 14,
              width: 10,
              height: 10,
              bgcolor: 'background.paper',
              transform: 'translateY(-50%) rotate(45deg)',
              zIndex: 0,
            },
          },
        }}
      >
        <Box sx={{ p: 2 }}>
          <Typography variant="subtitle2" sx={{ mb: 1.5, textAlign: 'center', fontWeight: 600, color: 'text.secondary' }}>
            Select Icon
          </Typography>
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 1.5 }}>
            {icons.map((icon) => (
              <Tooltip key={icon.id} title={icon.id.charAt(0).toUpperCase() + icon.id.slice(1)} arrow>
                <IconButton
                  onClick={() => { setSelectedIcon(icon.id); setAnchorEl(null); }}
                  sx={{ 
                    border: '2px solid',
                    borderColor: selectedIcon === icon.id ? 'primary.main' : 'transparent',
                    bgcolor: selectedIcon === icon.id ? 'action.selected' : 'action.hover',
                    color: selectedIcon === icon.id ? 'primary.main' : 'text.secondary',
                    '&:hover': {
                      bgcolor: selectedIcon === icon.id ? 'action.selected' : 'action.focus',
                      borderColor: selectedIcon === icon.id ? 'primary.main' : 'text.disabled',
                    },
                    width: 48,
                    height: 48,
                  }}
                >
                  {icon.component}
                </IconButton>
              </Tooltip>
            ))}
          </Box>
        </Box>
      </Popover>
      <Popover
        open={Boolean(colorAnchorEl)}
        anchorEl={colorAnchorEl}
        onClose={() => setColorAnchorEl(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      >
        <Box sx={{ p: 1, display: 'flex', gap: 1 }}>
          {colors.map((color) => (
            <IconButton 
              key={color} 
              size="small" 
              onClick={() => { setLogoColor(color); setColorAnchorEl(null); }}
            >
              <CircleIcon sx={{ color: color, border: '1px solid rgba(0, 0, 0, 0.2)', borderRadius: '50%' }} />
            </IconButton>
          ))}
        </Box>
      </Popover>
      <DialogContent>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: { xs: 2.25, sm: 2.75 }, mt: 1.25 }}>
          {submitError && (
            <Alert severity="error" sx={{ mb: 2 }}>{submitError}</Alert>
          )}
          <Box>
            <PasswordEntryFields
              values={{
                title,
                username,
                password,
                folder,
                url,
                expires,
                tagsList,
                remarks
              }}
              errors={errors}
              folderOptions={folderOptions}
              tagOptions={tagOptions}
              onChange={(key, value) => {
                if (key === 'title') setTitle(value);
                if (key === 'username') setUsername(value);
                if (key === 'password') setPassword(value);
                if (key === 'folder') setFolder(value || '');
                if (key === 'url') setUrl(value);
                if (key === 'expires') setExpires(value);
                if (key === 'tagsList') setTagsList(normalizeTagsArray(value));
                if (key === 'remarks') setRemarks(value);
              }}
              onClearError={(key) => {
                if (errors[key]) {
                  setErrors((prev) => ({ ...prev, [key]: null }));
                }
              }}
            />
          </Box>
          <Box>
            <Typography variant="subtitle2">TOTP Code</Typography>
            {!hasTotpSource && (
              <Box
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsTotpDragOver(true);
                }}
                onDragLeave={() => setIsTotpDragOver(false)}
                onDrop={async (e) => {
                  e.preventDefault();
                  setIsTotpDragOver(false);
                  const droppedFile = e.dataTransfer?.files?.[0];
                  await handleTotpFileSelect(droppedFile);
                }}
                sx={{
                  mt: 1,
                  px: { xs: 2, sm: 3 },
                  py: 2.5,
                  border: '1px dashed',
                  borderColor: isTotpDragOver ? 'primary.main' : (errors.totp ? 'error.main' : 'divider'),
                  borderRadius: 0.5,
                  bgcolor: isTotpDragOver ? 'action.hover' : 'background.paper',
                  transition: 'all 0.15s ease',
                  minHeight: 108
                }}
              >
                <Stack direction="row" spacing={2} alignItems="center" justifyContent="center" sx={{ minHeight: 54 }}>
                  <Box
                    sx={{
                      width: 46,
                      height: 36,
                      borderRadius: 0.5,
                      bgcolor: 'action.hover',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      border: '1px solid',
                      borderColor: 'divider'
                    }}
                  >
                    <ImageOutlinedIcon sx={{ color: 'text.secondary', fontSize: 24 }} />
                  </Box>
                  <Typography variant="body1" sx={{ color: 'text.primary' }}>
                    Drag an image here or 
                  </Typography>
                  <Button component="label" size="small" variant="text" sx={{ textTransform: 'none', minWidth: 0, p: 0, color: 'primary.main', fontSize: '1.05rem', textDecoration: 'underline', '&:hover': { textDecoration: 'underline', bgcolor: 'transparent', color: 'primary.dark' } }}>
                    upload a file
                    <input
                      type="file"
                      hidden
                      accept="image/*,.txt,.json,.csv,.xml,.yaml,.yml"
                      onChange={async (e) => {
                        const selectedFile = e.target.files?.[0];
                        await handleTotpFileSelect(selectedFile);
                        e.target.value = '';
                      }}
                    />
                  </Button>
                </Stack>
              </Box>
            )}
            {isTotpFromFile && hasTotpSource && (
              <Box sx={{ mt: 1, px: 1.25, py: 1, border: '1px solid', borderColor: totpPreviewError ? 'error.light' : 'divider', borderRadius: 1, bgcolor: 'background.default' }}>
                <Typography variant="caption" color="text.secondary">Current TOTP Code</Typography>
                {totpPreviewError ? (
                  <Typography variant="body2" color="error" sx={{ mt: 0.5 }}>
                    {totpPreviewError}
                  </Typography>
                ) : (
                  <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between" sx={{ mt: 0.5 }}>
                    <Typography variant="h6" sx={{ fontFamily: 'monospace', letterSpacing: 2, color: 'primary.main' }}>
                      {formatTotpCodeForDisplay(totpPreviewCode)}
                    </Typography>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <CircularProgress variant="determinate" value={(totpPreviewTimer / 30) * 100} size={20} thickness={5} />
                      <IconButton size="small" onClick={refreshTotpPreview}>
                        <RefreshIcon fontSize="small" />
                      </IconButton>
                    </Stack>
                  </Stack>
                )}
              </Box>
            )}
            {errors.totp && (
              <Typography variant="caption" color="error" sx={{ mt: 0.5, display: 'block' }}>
                {errors.totp}
              </Typography>
            )}
            {totp && (
              <Button
                size="small"
                color="error"
                variant="outlined"
                startIcon={<DeleteIcon fontSize="small" />}
                sx={{
                  mt: 0.75,
                  textTransform: 'none',
                  alignSelf: 'flex-start',
                  borderColor: 'error.light',
                  bgcolor: 'background.paper',
                  '&:hover': {
                    borderColor: 'error.main',
                    bgcolor: 'error.50'
                  }
                }}
                onClick={() => {
                  setTotp('');
                  setIsTotpFromFile(false);
                  if (errors.totp) setErrors((prev) => ({ ...prev, totp: null }));
                }}
              >
                Remove TOTP
              </Button>
            )}
          </Box>
          <Box>
            
            {customFields.map((field, index) => {
              if (field.type === 'file') return null;
              return (
              <Box key={index} sx={{ mt: 2 }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 0.5 }}>
                  <TextField
                    value={field.label}
                    onChange={(e) => handleFieldChange(index, 'label', e.target.value)}
                    placeholder="Field Name"
                    variant="standard"
                    size="small"
                    InputProps={{ disableUnderline: true }}
                    sx={{ '& .MuiInputBase-input': { fontSize: '0.875rem', fontWeight: 500, p: 0 } }}
                    error={!!errors[`customFieldLabel_${index}`]}
                    helperText={errors[`customFieldLabel_${index}`]}
                  />
                  <IconButton onClick={() => handleDeleteField(index)} size="small" sx={{ p: 0.5 }}>
                    <DeleteIcon fontSize="small" />
                  </IconButton>
                </Box>
                <TextField
                  placeholder="Value"
                  value={typeof field.value === 'object' ? '' : field.value}
                  onChange={(e) => handleFieldChange(index, 'value', e.target.value)}
                  size="small"
                  fullWidth
                  error={!!errors[`customFieldValue_${index}`]}
                  helperText={errors[`customFieldValue_${index}`]}
                />
              </Box>
            )})}
            {customFields.some(f => f.type === 'file') && (
              <Box sx={{ mt: 2 }}>
                <Typography variant="subtitle2" sx={{ mb: 0.5 }}>Attachments</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
                  Maximum file size: {MAX_ATTACHMENT_SIZE_LABEL}
                </Typography>
                <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1, overflow: 'hidden' }}>
                  {customFields.map((field, index) => {
                    if (field.type !== 'file') return null;
                    return (
                      <Box key={index} sx={{ 
                        p: 1, 
                        borderBottom: '1px solid',
                        borderColor: 'divider',
                        '&:last-child': { borderBottom: 'none' }
                      }}>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                        <Button
                          component="label"
                          variant="outlined"
                          size="small"
                          fullWidth
                          startIcon={<AttachFileIcon />}
                          sx={{ 
                            justifyContent: 'flex-start', 
                            textTransform: 'none', 
                            borderColor: errors[`customFieldValue_${index}`] ? 'error.main' : 'rgba(0, 0, 0, 0.23)', 
                            color: errors[`customFieldValue_${index}`] ? 'error.main' : (field.value ? 'text.primary' : 'text.secondary'),
                            minWidth: 0
                          }}
                        >
                          <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {(() => {
                              const val = field.value;
                              if (!val) return 'Choose File';
                              if (val instanceof File) return val.name;
                              if (typeof val === 'object') {
                                if (val.attachmentId) {
                                  const att = initialData?.attachments?.find(a => a._id === val.attachmentId);
                                  return att?.filename || val.name || 'Attached File';
                                }
                                return val.name || 'Attached File';
                              }
                              return val;
                            })()}
                          </Box>
                          <input type="file" hidden onChange={(e) => {
                            if (e.target.files?.[0]) {
                              handleFieldChange(index, 'value', e.target.files[0]);
                            }
                          }} />
                        </Button>
                        {overallProgress !== null && field.value instanceof File ? (
                           <Box sx={{ position: 'relative', display: 'inline-flex', mr: 1 }}>
                             <CircularProgress variant="determinate" value={overallProgress} size={24} />
                           </Box>
                        ) : null}
                        <IconButton onClick={() => handleDeleteField(index)} size="small">
                          <DeleteIcon fontSize="small" />
                        </IconButton>
                        </Box>
                        {errors[`customFieldValue_${index}`] && (
                          <Typography variant="caption" color="error" sx={{ mt: 0.5, ml: 1.5, display: 'block' }}>
                            {errors[`customFieldValue_${index}`]}
                          </Typography>
                        )}
                      </Box>
                    );
                  })}
                </Box>
              </Box>
            )}
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mt: 1 }}>
              <Button 
                startIcon={<AddIcon />} 
                onClick={(e) => setMenuAnchorEl(e.currentTarget)}
                sx={{ textTransform: 'none' }}
              >
                Add more
              </Button>
              <Tooltip title="Attach File">
                <IconButton onClick={() => handleAddCustomField('file')} color="primary">
                  <AttachFileIcon />
                </IconButton>
              </Tooltip>
            </Box>
            <Menu
              anchorEl={menuAnchorEl}
              open={Boolean(menuAnchorEl)}
              onClose={() => setMenuAnchorEl(null)}
              PaperProps={{ sx: { minWidth: 180 } }}
            >
              <MenuItem onClick={() => handleAddCustomField('text')}>
                <ListItemIcon>
                  <TextFieldsIcon fontSize="small" />
                </ListItemIcon>
                <ListItemText>Add a new field</ListItemText>
              </MenuItem>
            </Menu>
          </Box>
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={handleClose} color="inherit" disabled={isSubmitting}>
          Cancel
        </Button>
        <Button onClick={handleSave} variant="contained" disabled={isSubmitting || !isOnline}>
          {isSubmitting ? 'Saving...' : 'Save'}
        </Button>
      </DialogActions>
    </Dialog>
  );
};

export default PasswordForm;