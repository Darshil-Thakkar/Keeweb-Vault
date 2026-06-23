import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useTheme, alpha } from '@mui/material/styles';
import { useAuth } from '../context/AuthContext';
import { useVault } from '../context/VaultContext';
import Box from '@mui/material/Box';
import Paper from '@mui/material/Paper';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Avatar from '@mui/material/Avatar';
import Chip from '@mui/material/Chip';
import Typography from '@mui/material/Typography';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import Tooltip from '@mui/material/Tooltip';
import Breadcrumbs from '@mui/material/Breadcrumbs';
import Link from '@mui/material/Link';
import TextField from '@mui/material/TextField';
import InputAdornment from '@mui/material/InputAdornment';
import Alert from '@mui/material/Alert';
import Snackbar from '@mui/material/Snackbar';
import Skeleton from '@mui/material/Skeleton';
import CircularProgress from '@mui/material/CircularProgress';
import Divider from '@mui/material/Divider';
import FormControlLabel from '@mui/material/FormControlLabel';
import Checkbox from '@mui/material/Checkbox';
import Drawer from '@mui/material/Drawer';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogActions from '@mui/material/DialogActions';
import Tabs from '@mui/material/Tabs';
import Tab from '@mui/material/Tab';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import ListItemText from '@mui/material/ListItemText';
import ListItemAvatar from '@mui/material/ListItemAvatar';
import useMediaQuery from '@mui/material/useMediaQuery';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import AddIcon from '@mui/icons-material/Add';
import HomeIcon from '@mui/icons-material/Home';
import NavigateNextIcon from '@mui/icons-material/NavigateNext';
import RefreshIcon from '@mui/icons-material/Refresh';
import SearchIcon from '@mui/icons-material/Search';
import FileUploadIcon from '@mui/icons-material/FileUpload';
import RestoreFromTrashIcon from '@mui/icons-material/RestoreFromTrash';
import DeleteForeverIcon from '@mui/icons-material/DeleteForever';
import DeleteSweepIcon from '@mui/icons-material/DeleteSweep';
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded';
import PersonOutlineIcon from '@mui/icons-material/PersonOutline';
import VpnKeyOutlinedIcon from '@mui/icons-material/VpnKeyOutlined';
import SecurityOutlinedIcon from '@mui/icons-material/SecurityOutlined';
import LockOpenRoundedIcon from '@mui/icons-material/LockOpenRounded';
import GroupIcon from '@mui/icons-material/Group';
import PasswordList from '../components/passwordlist';
import FolderList from '../components/folderlist';
import FolderForm from '../components/folderform';
import ShareForm from '../components/shareform';
import PasswordDetailsDrawer from '../components/passworddetailsdrawer';
import PasswordForm from '../components/passwordform';
import CsvImportDialog from '../components/CsvImportDialog';
import Managetags from '../components/managetags';
import { useKeeWebWebSocket } from '../hooks/useKeeWebWebSocket';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { formatDate, formatDateTime } from '../utils/dateUtils';
import { getIcon } from '../utils/iconUtils';
import { buildPasswordEncryptionPayload } from '../utils/encryption';
import {
  generateDataKey,
  encryptPayloadWithDataKey,
  importPublicKeyPem,
  importPublicKeyBase64,
  wrapDataKeyAsymmetric
} from '../utils/cryptoUtils';
import { parsePasswordCsvTable, mapPasswordCsvRows } from '../utils/csvImport';
const boxSvg = '/box.svg';
const folderSvg = '/folder.svg';
const trashSvg = '/trash.svg';
import CachedSvg from '../components/CachedSvg';

const adminViewedPasswordsSession = new Set();

const getAdaptiveShareConcurrency = () => {
  const cores = Number(globalThis?.navigator?.hardwareConcurrency || 4);
  const baseline = Math.floor(cores / 2);
  return Math.max(2, Math.min(6, Number.isFinite(baseline) ? baseline : 2));
};

const PAGE_SIZE = 5;

const hexToUint8Array = (hex) => {
  const normalized = String(hex || '').trim().toLowerCase();
  if (!normalized || normalized.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(normalized)) {
    throw new Error('Invalid encrypted payload format');
  }

  const out = new Uint8Array(normalized.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(normalized.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
};

const pemToArrayBuffer = (pem, type) => {
  const begin = `-----BEGIN ${type}-----`;
  const end = `-----END ${type}-----`;
  const sanitized = String(pem || '')
    .replace(begin, '')
    .replace(end, '')
    .replace(/\s+/g, '');

  if (!sanitized) {
    throw new Error('Invalid PEM key format');
  }

  const binary = atob(sanitized);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
};

const importEscrowPrivateKey = async (privateKeyPem) => {
  return window.crypto.subtle.importKey(
    'pkcs8',
    pemToArrayBuffer(privateKeyPem, 'PRIVATE KEY'),
    { name: 'RSA-OAEP', hash: 'SHA-256' },
    false,
    ['decrypt']
  );
};

const decryptPasswordWithEscrowPem = async (passwordEntry, privateKeyPem) => {
  if (!passwordEntry?.encryptedKeyForEscrow || !passwordEntry?.encryptedData || !passwordEntry?.iv || !passwordEntry?.authTag) {
    throw new Error('This entry is missing escrow key material. Re-save or re-escrow the entry before recovery.');
  }

  const rsaPrivateKey = await importEscrowPrivateKey(privateKeyPem);

  const wrappedDataKey = hexToUint8Array(passwordEntry.encryptedKeyForEscrow);
  const rawDataKey = await window.crypto.subtle.decrypt(
    { name: 'RSA-OAEP' },
    rsaPrivateKey,
    wrappedDataKey
  );

  const aesDataKey = await window.crypto.subtle.importKey(
    'raw',
    rawDataKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );

  const ciphertext = hexToUint8Array(passwordEntry.encryptedData);
  const authTag = hexToUint8Array(passwordEntry.authTag);
  const iv = hexToUint8Array(passwordEntry.iv);

  const combinedCipher = new Uint8Array(ciphertext.length + authTag.length);
  combinedCipher.set(ciphertext, 0);
  combinedCipher.set(authTag, ciphertext.length);

  const decryptedBuffer = await window.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    aesDataKey,
    combinedCipher
  );

  const decryptedPayload = JSON.parse(new TextDecoder().decode(decryptedBuffer));
  const decryptedPassword = String(decryptedPayload?.password || '').trim();

  if (!decryptedPassword) {
    throw new Error('Escrow decryption succeeded but password field was empty');
  }

  return decryptedPayload;
};

const unwrapDataKeyFromEscrowPem = async (passwordEntry, privateKeyPem) => {
  if (!passwordEntry?.encryptedKeyForEscrow) {
    throw new Error('This entry cannot be shared because escrow key material is missing.');
  }

  const rsaPrivateKey = await importEscrowPrivateKey(privateKeyPem);
  const wrappedDataKey = hexToUint8Array(passwordEntry.encryptedKeyForEscrow);
  const rawDataKey = await window.crypto.subtle.decrypt(
    { name: 'RSA-OAEP' },
    rsaPrivateKey,
    wrappedDataKey
  );

  return window.crypto.subtle.importKey(
    'raw',
    rawDataKey,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
};


const hasEscrowPayload = (entry) => {
  return Boolean(
    entry &&
    typeof entry.encryptedKeyForEscrow === 'string' && entry.encryptedKeyForEscrow.trim() &&
    typeof entry.encryptedData === 'string' && entry.encryptedData.trim() &&
    typeof entry.iv === 'string' && entry.iv.trim() &&
    typeof entry.authTag === 'string' && entry.authTag.trim()
  );
};

const normalizeAdminVaultError = (message) => {
  const raw = String(message || '').trim();
  if (!raw) return 'Something went wrong. Please try again.';

  return raw;
};

const AdminUserVault = ({ toggleTheme, themeMode }) => {
    // (Escrow) No admin shares dialog needed
    // State for active admin IDs
    const [activeAdminIds, setActiveAdminIds] = useState([]);
  // Escrow recovery dialog state
  const [escrowDialogOpen, setEscrowDialogOpen] = useState(false);
  const [escrowKeyInput, setEscrowKeyInput] = useState('');
  const [escrowDecrypting, setEscrowDecrypting] = useState(false);
  const [escrowError, setEscrowError] = useState('');
  const [pendingEscrowPassword, setPendingEscrowPassword] = useState(null);
  const [pendingEscrowTarget, setPendingEscrowTarget] = useState('active');
  const [pendingEscrowActionLabel, setPendingEscrowActionLabel] = useState('');
  const [csvDialogOpen, setCsvDialogOpen] = useState(false);
  const [csvHeaders, setCsvHeaders] = useState([]);
  const [csvRows, setCsvRows] = useState([]);
  const [csvMapping, setCsvMapping] = useState({});
  const [csvImporting, setCsvImporting] = useState(false);
  const [importNotice, setImportNotice] = useState({ open: false, message: '', severity: 'success' });
  const [escrowSessionPrivateKey, setEscrowSessionPrivateKey] = useState('');
  const { apiClient, isLoaded, isSignedIn, isAdmin } = useAuth();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('sm'));
  const { isVaultUnlocked } = useVault();
  const { lastMessage } = useKeeWebWebSocket();
  const navigate = useNavigate();
  const { userId } = useParams();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [userInfo, setUserInfo] = useState(null);
  const [folders, setFolders] = useState([]);
  const [passwords, setPasswords] = useState([]);
  const [activeTab, setActiveTab] = useState('passwords');
  const [folderSearch, setFolderSearch] = useState('');
  const [passwordSearch, setPasswordSearch] = useState('');
  const [trashSearch, setTrashSearch] = useState('');

  const [folderDialogOpen, setFolderDialogOpen] = useState(false);
  const [confirmDeleteFolderId, setConfirmDeleteFolderId] = useState(null);
  const [deleteContents, setDeleteContents] = useState(false);
  const [folderEditing, setFolderEditing] = useState(null);
  const [folderParentId, setFolderParentId] = useState('');
  const [rootFolderPage, setRootFolderPage] = useState(1);
  const [detailFolderPage, setDetailFolderPage] = useState(1);
  const [rootPasswordPage, setRootPasswordPage] = useState(1);
  const [detailPasswordPage, setDetailPasswordPage] = useState(1);
  const [trashPage, setTrashPage] = useState(1);

  const [passwordFormOpen, setPasswordFormOpen] = useState(false);
  const [passwordFormInitialData, setPasswordFormInitialData] = useState(null);
  const [passwordFormTargetId, setPasswordFormTargetId] = useState(null);
  const [selectedFolder, setSelectedFolder] = useState(null);
  const [selectedPassword, setSelectedPassword] = useState(null);
  const [selectedTrashPassword, setSelectedTrashPassword] = useState(null);
  const [drawerTrashPassword, setDrawerTrashPassword] = useState(null);
  const [drawerPassword, setDrawerPassword] = useState(null);
  const [confirmTrashDeleteId, setConfirmTrashDeleteId] = useState(null);
  const [confirmEmptyTrashOpen, setConfirmEmptyTrashOpen] = useState(false);
  const [folderAccessOpen, setFolderAccessOpen] = useState(false);
  const [folderAccessLoading, setFolderAccessLoading] = useState(false);
  const [folderAccessError, setFolderAccessError] = useState('');
  const [folderAccessTarget, setFolderAccessTarget] = useState(null);
  const [folderAccessRecipients, setFolderAccessRecipients] = useState([]);
  const [revokingFolderAccessUserId, setRevokingFolderAccessUserId] = useState('');
  const [shareFolderOpen, setShareFolderOpen] = useState(false);
  const [shareTargetFolder, setShareTargetFolder] = useState(null);
  const [shareTeams, setShareTeams] = useState([]);
  const selectedPasswordRef = useRef(null);
  const foldersRef = useRef([]);
  const hasLoadedVaultDataRef = useRef(false);
  const pendingEscrowActionRef = useRef(null);
  const hasEscrowSession = Boolean(escrowSessionPrivateKey && String(userId || '').trim());
  const getAdminEscrowVerifiedRequestConfig = () => ({
    headers: {
      'x-admin-escrow-verified': hasEscrowSession ? 'true' : 'false'
    }
  });

  const showVaultNotice = (message, severity = 'success') => {
    setImportNotice({
      open: true,
      message: String(message || ''),
      severity
    });
  };

  const topActionButtonSx = {
    minHeight: 40,
    px: 2,
    borderRadius: 2,
    textTransform: 'none',
    fontWeight: 700,
    boxShadow: 'none'
  };

  const createButtonSx = {
    minHeight: 40,
    px: 2,
    borderRadius: 2,
    textTransform: 'none',
    fontWeight: 700,
    boxShadow: 'none',
    whiteSpace: 'nowrap',
    width: { xs: '100%', sm: 'auto' }
  };

  const searchFieldSx = {
    minWidth: { sm: 260 },
    '& .MuiOutlinedInput-root': {
      minHeight: 40,
      borderRadius: 2,
      bgcolor: 'background.paper'
    }
  };

  const paginationButtonSx = {
    minHeight: { xs: 44, sm: 32 },
    px: { xs: 2, sm: 1.5 },
    textTransform: 'none'
  };

  const folderMap = useMemo(() => {
    const map = new Map();
    folders.forEach((f) => map.set(String(f._id), f));
    return map;
  }, [folders]);

  const folderPathMap = useMemo(() => {
    const getPath = (folder) => {
      const path = [folder.title];
      let current = folder;
      while (current?.parentId) {
        const parent = folderMap.get(String(current.parentId));
        if (!parent) break;
        path.unshift(parent.title);
        current = parent;
      }
      return path.join('/');
    };

    const pathToId = new Map();
    const idToPath = new Map();
    folders.forEach((folder) => {
      const path = getPath(folder);
      pathToId.set(path, String(folder._id));
      idToPath.set(String(folder._id), path);
    });
    return {
      pathToId,
      idToPath,
      folderOptions: Array.from(pathToId.keys()).sort((a, b) => a.localeCompare(b))
    };
  }, [folders, folderMap]);

  const tagOptions = useMemo(() => {
    const set = new Set();
    passwords.forEach((password) => {
      (password.tags || []).forEach((tag) => {
        const title = String(tag?.title || '').trim();
        if (title) set.add(title);
      });
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [passwords]);

  const filteredFolders = useMemo(() => {
    const query = String(folderSearch || '').trim().toLowerCase();
    const matches = query ? folders.filter((folder) => {
      const title = String(folder?.title || '').toLowerCase();
      const parentTitle = folder?.parentId
        ? String(folderMap.get(String(folder.parentId))?.title || '').toLowerCase()
        : '';
      return title.includes(query) || parentTitle.includes(query);
    }) : [...folders];

    return matches.sort((a, b) => {
      const dateA = new Date(a?.updatedAt || a?.createdAt || 0);
      const dateB = new Date(b?.updatedAt || b?.createdAt || 0);
      return dateB - dateA;
    });
  }, [folders, folderMap, folderSearch]);

  const selectedFolderId = selectedFolder ? String(selectedFolder._id || selectedFolder.id || '') : null;

  const folderDetailFolders = useMemo(() => {
    if (!selectedFolderId) return [];
    return folders
      .filter((folder) => String(folder?.parentId || '') === selectedFolderId)
      .sort((a, b) => {
        const dateA = new Date(a?.updatedAt || a?.createdAt || 0);
        const dateB = new Date(b?.updatedAt || b?.createdAt || 0);
        return dateB - dateA;
      });
  }, [folders, selectedFolderId]);

  const folderDetailPasswords = useMemo(() => {
    if (!selectedFolderId) return [];
    return passwords.filter((password) => {
      if (password?.isDeleted) return false;
      const folderId = String(password?.folder?._id || password?.folder || '');
      return folderId === selectedFolderId;
    });
  }, [passwords, selectedFolderId]);

  const folderListItems = useMemo(() => {
    const source = selectedFolderId
      ? folderDetailFolders
      : filteredFolders.filter((folder) => !folder.parentId);

    return source.map((folder) => {
      const folderId = String(folder?._id || '');
      const subfolderCount = folders.filter((candidate) => String(candidate?.parentId || '') === folderId).length;
      const passwordCount = passwords.filter((password) => String(password?.folder?._id || password?.folder || '') === folderId).length;

      return {
        ...folder,
        id: folderId,
        subfolderCount,
        passwordCount,
        count: passwordCount,
        parentId: folder?.parentId ? String(folder.parentId) : null
      };
    });
  }, [selectedFolderId, filteredFolders, folderDetailFolders, folders, passwords]);

  const selectedFolderBreadcrumbs = useMemo(() => {
    if (!selectedFolderId) return [];

    const crumbs = [];
    let current = folders.find((folder) => String(folder?._id || '') === selectedFolderId) || null;

    while (current) {
      crumbs.unshift(current);
      if (!current.parentId) break;
      current = folders.find((folder) => String(folder?._id || '') === String(current.parentId)) || null;
    }

    return crumbs;
  }, [folders, selectedFolderId]);

  const mobileFolderBreadcrumbs = useMemo(() => {
    if (!isMobile || selectedFolderBreadcrumbs.length <= 2) {
      return selectedFolderBreadcrumbs.map((crumb) => ({ type: 'crumb', crumb }));
    }

    return [
      { type: 'ellipsis', id: 'mobile-breadcrumb-ellipsis' },
      ...selectedFolderBreadcrumbs.slice(-2).map((crumb) => ({ type: 'crumb', crumb }))
    ];
  }, [isMobile, selectedFolderBreadcrumbs]);

  const filteredPasswords = useMemo(() => {
    const query = String(passwordSearch || '').trim().toLowerCase();
    const activePasswords = passwords.filter((password) => !password?.isDeleted);
    if (!query) return activePasswords;

    return activePasswords.filter((password) => {
      const title = String(password?.title || '').toLowerCase();
      const folderTitle = String(password?.folder?.title || '').toLowerCase();
      const tags = Array.isArray(password?.tags)
        ? password.tags.map((tag) => String(tag?.title || '')).join(' ').toLowerCase()
        : '';
      return title.includes(query) || folderTitle.includes(query) || tags.includes(query);
    });
  }, [passwords, passwordSearch]);

  const filteredTrashPasswords = useMemo(() => {
    const query = String(trashSearch || '').trim().toLowerCase();
    const trashItems = passwords
      .filter((password) => password?.isDeleted)
      .sort((a, b) => new Date(b?.deletedAt || b?.updatedAt || b?.createdAt || 0) - new Date(a?.deletedAt || a?.updatedAt || a?.createdAt || 0));

    if (!query) return trashItems;

    return trashItems.filter((password) => {
      const title = String(password?.title || '').toLowerCase();
      const folderTitle = String(password?.folder?.title || '').toLowerCase();
      const tags = Array.isArray(password?.tags)
        ? password.tags.map((tag) => String(tag?.title || '')).join(' ').toLowerCase()
        : '';
      return title.includes(query) || folderTitle.includes(query) || tags.includes(query);
    });
  }, [passwords, trashSearch]);

  const pagedRootFolders = useMemo(() => {
    const start = (rootFolderPage - 1) * PAGE_SIZE;
    return folderListItems.slice(start, start + PAGE_SIZE);
  }, [folderListItems, rootFolderPage]);

  const pagedDetailFolders = useMemo(() => {
    const start = (detailFolderPage - 1) * PAGE_SIZE;
    return folderListItems.slice(start, start + PAGE_SIZE);
  }, [folderListItems, detailFolderPage]);

  const pagedRootPasswords = useMemo(() => {
    const start = (rootPasswordPage - 1) * PAGE_SIZE;
    return filteredPasswords.slice(start, start + PAGE_SIZE);
  }, [filteredPasswords, rootPasswordPage]);

  const pagedDetailPasswords = useMemo(() => {
    const start = (detailPasswordPage - 1) * PAGE_SIZE;
    return folderDetailPasswords.slice(start, start + PAGE_SIZE);
  }, [folderDetailPasswords, detailPasswordPage]);

  const pagedTrashPasswords = useMemo(() => {
    const start = (trashPage - 1) * PAGE_SIZE;
    return filteredTrashPasswords.slice(start, start + PAGE_SIZE);
  }, [filteredTrashPasswords, trashPage]);

  const availablePasswordsForFolderForm = useMemo(() => {
    return passwords.filter((password) => {
      if (password?.isDeleted) return false;
      const ownerId = String(password?.userId || '').trim();
      if (!ownerId) return true;
      return ownerId === String(userId || '');
    });
  }, [passwords, userId]);

  useEffect(() => {
    setEscrowSessionPrivateKey('');
    setEscrowDialogOpen(false);
    setEscrowKeyInput('');
    setEscrowDecrypting(false);
    setEscrowError('');
    setPendingEscrowPassword(null);
    setPendingEscrowTarget('active');
    setPendingEscrowActionLabel('');
    pendingEscrowActionRef.current = null;
  }, [userId]);

  useEffect(() => {
    if (!isVaultUnlocked) {
      setEscrowSessionPrivateKey('');
      setEscrowDialogOpen(false);
      setEscrowKeyInput('');
      setEscrowDecrypting(false);
      setEscrowError('');
      setPendingEscrowPassword(null);
      setPendingEscrowTarget('active');
      setPendingEscrowActionLabel('');
      pendingEscrowActionRef.current = null;
    }
  }, [isVaultUnlocked]);


  const loadVaultData = async (options = {}) => {
    const silent = options?.silent === true;
    if (!silent && !hasLoadedVaultDataRef.current) {
      setLoading(true);
    }
    setError('');
    try {
      const [userRes, foldersRes, passwordsRes, adminsRes] = await Promise.all([
        apiClient.get(`/api/admin/users/${userId}`),
        apiClient.get(`/api/admin/users/${userId}/folders`),
        apiClient.get(`/api/admin/users/${userId}/passwords`, { params: { includeDeleted: true } }),
        apiClient.get(`/api/admin/users?role=admin&isActive=true&isDeleted=false`)
      ]);

      if (!userRes.data?.success) {
        throw new Error(userRes.data?.message || 'Failed to load user details');
      }
      if (!foldersRes.data?.success) {
        throw new Error(foldersRes.data?.message || 'Failed to load folders');
      }
      if (!passwordsRes.data?.success) {
        throw new Error(passwordsRes.data?.message || 'Failed to load passwords');
      }
      if (!adminsRes.data?.success) {
        throw new Error(adminsRes.data?.message || 'Failed to load admin users');
      }

      setUserInfo(userRes.data.data || null);
      setFolders(foldersRes.data.data || []);
      setPasswords(passwordsRes.data.data || []);
      // Extract admin IDs
      setActiveAdminIds((adminsRes.data.data || []).map(a => a._id));
      hasLoadedVaultDataRef.current = true;
    } catch (err) {
      setError(normalizeAdminVaultError(err?.response?.data?.message || err.message || 'Failed to load user vault data'));
    } finally {
      hasLoadedVaultDataRef.current = true;
      setLoading(false);
    }
  };

  useEffect(() => {
    window.scrollTo(0, 0);
    if (isVaultUnlocked) {
      hasLoadedVaultDataRef.current = false;
      loadVaultData();
    }
  }, [userId]);

  useEffect(() => {
    setRootFolderPage(1);
  }, [folderSearch]);

  useEffect(() => {
    setRootPasswordPage(1);
  }, [passwordSearch]);

  useEffect(() => {
    setTrashPage(1);
  }, [trashSearch]);

  useEffect(() => {
    setDetailFolderPage(1);
    setDetailPasswordPage(1);
  }, [selectedFolderId]);

  useEffect(() => {
    const maxPage = Math.max(1, Math.ceil(folderListItems.length / PAGE_SIZE));
    if (!selectedFolder && rootFolderPage > maxPage) {
      setRootFolderPage(maxPage);
    }
    if (selectedFolder && detailFolderPage > maxPage) {
      setDetailFolderPage(maxPage);
    }
  }, [folderListItems.length, selectedFolder, rootFolderPage, detailFolderPage]);

  useEffect(() => {
    const rootMaxPage = Math.max(1, Math.ceil(filteredPasswords.length / PAGE_SIZE));
    if (rootPasswordPage > rootMaxPage) {
      setRootPasswordPage(rootMaxPage);
    }
  }, [filteredPasswords.length, rootPasswordPage]);

  useEffect(() => {
    const detailMaxPage = Math.max(1, Math.ceil(folderDetailPasswords.length / PAGE_SIZE));
    if (detailPasswordPage > detailMaxPage) {
      setDetailPasswordPage(detailMaxPage);
    }
  }, [folderDetailPasswords.length, detailPasswordPage]);

  useEffect(() => {
    const trashMaxPage = Math.max(1, Math.ceil(filteredTrashPasswords.length / PAGE_SIZE));
    if (trashPage > trashMaxPage) {
      setTrashPage(trashMaxPage);
    }
  }, [filteredTrashPasswords.length, trashPage]);

  useEffect(() => {
    selectedPasswordRef.current = selectedPassword;
  }, [selectedPassword]);

  useEffect(() => {
    if (!selectedPassword) return;
    const matched = passwords.find((p) => String(p._id) === String(selectedPassword._id));
    if (!matched) {
      setSelectedPassword(null);
      setDrawerPassword(null);
      return;
    }
    setSelectedPassword(matched);
    setDrawerPassword((prev) => ({
      ...(prev || {}),
      ...matched
    }));
  }, [passwords, selectedPassword]);

  useEffect(() => {
    if (!selectedTrashPassword) return;
    const matched = passwords.find((p) => String(p._id) === String(selectedTrashPassword._id));
    if (!matched || !matched.isDeleted) {
      setSelectedTrashPassword(null);
      setDrawerTrashPassword(null);
      return;
    }
    setSelectedTrashPassword(matched);
    setDrawerTrashPassword((prev) => ({
      ...(prev || {}),
      ...matched
    }));
  }, [passwords, selectedTrashPassword]);

  useEffect(() => {
    foldersRef.current = folders;
  }, [folders]);

  useEffect(() => {
    if (!selectedFolder) return;
    const matched = folders.find((folder) => String(folder._id) === String(selectedFolder._id || selectedFolder.id));
    if (!matched) {
      setSelectedFolder(null);
      return;
    }
    if (matched !== selectedFolder) {
      setSelectedFolder(matched);
    }
  }, [folders, selectedFolder]);

  useEffect(() => {
    if (!lastMessage?.type) return;

    // Real-time folder updates
    if (
      lastMessage.type === 'folderCreated' ||
      lastMessage.type === 'folderUpdated' ||
      lastMessage.type === 'folderDeleted'
    ) {
      // Only reload if the folder belongs to the current user
      if (
        lastMessage.data &&
        (String(lastMessage.data.userId) === String(userId) || String(lastMessage.data.userId) === String(userId))
      ) {
        const folderData = lastMessage.data;
        const folderId = typeof folderData === 'string' ? folderData : (folderData?._id || folderData?.id || lastMessage.id);
        const isOwner = folderData?.userId && String(folderData.userId) === String(userId);
        const isShared = folderId && foldersRef.current.some(f => String(f._id) === String(folderId));

        if (isOwner || isShared || (folderData && folderData.userId === undefined)) {
          loadVaultData({ silent: true });
        } else if (lastMessage.data && lastMessage.data.userId === undefined) {
          // Some folder events may not include userId, so reload just in case
          loadVaultData({ silent: true });
        }
        return;
      }
    }

    if (lastMessage.type === 'passwordCreated' || lastMessage.type === 'passwordUpdated' || lastMessage.type === 'passwordRestored') {
      const incoming = lastMessage.data;
      if (!incoming || typeof incoming !== 'object') return;
      if (String(incoming.userId || '') !== String(userId)) return;

      setPasswords((prev) => {
        const isOwner = String(incoming.userId || '') === String(userId);
        const exists = prev.some((p) => String(p._id) === String(incoming._id));
        if (!isOwner && !exists) return prev;

        const index = prev.findIndex((p) => String(p._id) === String(incoming._id));
        if (index === -1) {
          return [incoming, ...prev];
        }
        const next = [...prev];
        next[index] = { ...next[index], ...incoming };
        return next;
      });

      const currentSelected = selectedPasswordRef.current;
      if (currentSelected && String(currentSelected._id) === String(incoming._id)) {
        setSelectedPassword(incoming);
        setDrawerPassword((prev) => ({ ...prev, ...incoming }));
      }
      return;
    }

    if (lastMessage.type === 'passwordDeleted' || lastMessage.type === 'passwordPermanentlyDeleted') {
      if (lastMessage?.data?.userId && String(lastMessage.data.userId) !== String(userId)) {
        return;
      }

      const deletedId = lastMessage.id || lastMessage?.data?.id || (typeof lastMessage.data === 'string' ? lastMessage.data : null);
      if (!deletedId) return;

      setPasswords((prev) => {
        const exists = prev.some((p) => String(p._id) === String(deletedId));
        if (!exists) return prev;
        return prev.filter((p) => String(p._id) !== String(deletedId));
      });

      const currentSelected = selectedPasswordRef.current;
      if (currentSelected && String(currentSelected._id) === String(deletedId)) {
        setSelectedPassword(null);
        setDrawerPassword(null);
      }
    }
  }, [lastMessage, userId]);

  const requestEscrowForFolderOperation = (actionLabel, action) => {
    if (hasEscrowSession) {
      if (typeof action === 'function') action();
      return;
    }

    pendingEscrowActionRef.current = typeof action === 'function' ? action : null;
    setPendingEscrowActionLabel(String(actionLabel || 'this folder operation'));
    setPendingEscrowPassword(null);
    setPendingEscrowTarget('folderAction');
    setEscrowKeyInput('');
    setEscrowError('');
    setEscrowDialogOpen(true);
  };

  const openCreateFolderDialog = (parentId = '') => {
    requestEscrowForFolderOperation('create folders', () => {
      setFolderEditing(null);
      setFolderParentId(parentId);
      setFolderDialogOpen(true);
    });
  };

  const openEditFolderDialog = (folder) => {
    requestEscrowForFolderOperation('edit folders', () => {
      const folderId = String(folder?._id || folder?.id || '');
      const associatedPwdIds = availablePasswordsForFolderForm
        .filter((password) => String(password?.folder?._id || password?.folder || '') === folderId)
        .filter((password) => password && String(password?.folder?._id || password?.folder || '') === folderId)
        .map((password) => password._id || password.id)
        .filter(Boolean);

      setFolderEditing({
        ...folder,
        associatedPwdIds
      });
      setFolderParentId(folder?.parentId ? String(folder.parentId) : '');
      setFolderDialogOpen(true);
    });
  };

  const buildFolderEscrowCreateFields = async () => {
    const escrowRes = await apiClient.get('/api/admin/escrow-status');
    const escrowConfig = escrowRes?.data?.data;
    if (!escrowConfig?.enabled || !escrowConfig?.publicKeyPem) {
      throw new Error('Admin escrow is not configured. Cannot create folder escrow payload.');
    }

    const folderDataKey = await generateDataKey();
    const escrowPublicKey = await importPublicKeyPem(escrowConfig.publicKeyPem);
    const wrappedAdminKey = await wrapDataKeyAsymmetric(folderDataKey, escrowPublicKey);

    return {
      wrappedAdminKey,
      adminKeyId: escrowConfig.keyId || 'default-v1'
    };
  };

  const saveFolder = async (name, selectedPasswordIds = []) => {
    try {
      if (!hasEscrowSession) {
        setError('Unlock admin escrow session to modify folders.');
        return;
      }

      const normalizedTitle = String(name || '').trim();
      if (!normalizedTitle) {
        setError('Folder title is required');
        return;
      }

      let targetFolderId = null;

      if (folderEditing) {
        const patchPayload = {
          title: normalizedTitle,
          parentId: folderParentId || null
        };

        if (!folderEditing?.wrappedAdminKey) {
          Object.assign(patchPayload, await buildFolderEscrowCreateFields());
        }

        await apiClient.patch(`/api/admin/users/${userId}/folders/${folderEditing._id}`, patchPayload, getAdminEscrowVerifiedRequestConfig());
        targetFolderId = String(folderEditing._id);
      } else {
        const escrowFields = await buildFolderEscrowCreateFields();
        const response = await apiClient.post(`/api/admin/users/${userId}/folders`, {
          title: normalizedTitle,
          parentId: folderParentId || null,
          ...escrowFields
        }, getAdminEscrowVerifiedRequestConfig());
        targetFolderId = String(response?.data?.data?._id || '');
      }

      if (targetFolderId && selectedPasswordIds.length > 0) {
        await Promise.all(selectedPasswordIds.map((passwordId) => apiClient.patch(`/api/admin/users/${userId}/passwords/${passwordId}`, {
          folder: targetFolderId
        }, getAdminEscrowVerifiedRequestConfig())));
      }

      setFolderDialogOpen(false);
      setFolderEditing(null);
      await loadVaultData({ silent: true });
    } catch (err) {
      setError(normalizeAdminVaultError(err?.response?.data?.message || 'Failed to save folder'));
    }
  };

  const deleteFolder = async (folderId) => {
    requestEscrowForFolderOperation('delete folders', () => {
      setConfirmDeleteFolderId(folderId);
      setDeleteContents(false);
    });
  };

  const openFolderAccessDialog = async (folder) => {
    requestEscrowForFolderOperation('manage folder access', async () => {
      const folderId = String(folder?._id || folder?.id || '');
      if (!folderId) return;

      setFolderAccessOpen(true);
      setFolderAccessTarget(folder);
      setFolderAccessLoading(true);
      setFolderAccessError('');

      try {
        const response = await apiClient.get(`/api/folder/access/${folderId}`, {
          params: { ownerUserId: userId },
          ...getAdminEscrowVerifiedRequestConfig()
        });

        if (!response.data?.success) {
          throw new Error(response.data?.message || 'Failed to load folder access list');
        }

        setFolderAccessRecipients(Array.isArray(response.data?.data?.recipients) ? response.data.data.recipients : []);
      } catch (err) {
        setFolderAccessRecipients([]);
        setFolderAccessError(normalizeAdminVaultError(err?.response?.data?.message || err?.message || 'Failed to load folder access list'));
      } finally {
        setFolderAccessLoading(false);
      }
    });
  };

  const openFolderShareDialog = async (folder) => {
    requestEscrowForFolderOperation('share folders', async () => {
      const folderId = String(folder?._id || folder?.id || '').trim();
      if (!folderId) return;

      setShareTargetFolder(folder);
      setShareFolderOpen(true);

      try {
        const response = await apiClient.get('/api/team/get');
        if (response?.data?.success && Array.isArray(response?.data?.data)) {
          setShareTeams(response.data.data);
        } else {
          setShareTeams([]);
        }
      } catch {
        setShareTeams([]);
      }
    });
  };

  const closeFolderShareDialog = () => {
    setShareFolderOpen(false);
    setShareTargetFolder(null);
  };

  const handleAdminShareFolder = async (payload) => {
    if (!hasEscrowSession) {
      return { success: false, message: 'Unlock admin escrow session first to share folders.' };
    }

    const targetFolder = shareTargetFolder || selectedFolder;
    const folderId = String(targetFolder?._id || targetFolder?.id || '').trim();
    if (!folderId) {
      return { success: false, message: 'No folder selected.' };
    }

    try {
      const recipientType = String(payload?.recipientType || 'user').trim().toLowerCase();
      const validityExpiresAt = payload?.validityExpiresAt || null;
      const message = String(payload?.message || '').trim();
      const folderKey = await generateDataKey();

      const subtreeFolderIds = new Set();
      const queue = [folderId];
      while (queue.length > 0) {
        const currentFolderId = String(queue.shift() || '').trim();
        if (!currentFolderId || subtreeFolderIds.has(currentFolderId)) continue;

        subtreeFolderIds.add(currentFolderId);
        const childFolders = (folders || []).filter((folderItem) => String(folderItem?.parentId || '') === currentFolderId);
        childFolders.forEach((childFolder) => {
          const childId = String(childFolder?._id || childFolder?.id || '').trim();
          if (childId && !subtreeFolderIds.has(childId)) {
            queue.push(childId);
          }
        });
      }

      const ownedPasswordsInTree = (passwords || [])
        .filter((entry) => !entry?.isDeleted)
        .filter((entry) => String(entry?.userId || '') === String(userId || ''))
        .filter((entry) => {
          const passwordFolderId = String(entry?.folder?._id || entry?.folder || '').trim();
          return Boolean(passwordFolderId && subtreeFolderIds.has(passwordFolderId));
        });

      if (ownedPasswordsInTree.length > 0 && !escrowSessionPrivateKey) {
        return {
          success: false,
          message: 'Unlock admin escrow session first to share internal passwords in this folder.'
        };
      }

      let sharedPasswords = 0;
      let failedPasswords = 0;
      const PASSWORD_SHARE_CONCURRENCY = getAdaptiveShareConcurrency();

      if (recipientType === 'team') {
        const teamId = String(payload?.teamId || '').trim();
        if (!teamId) return { success: false, message: 'Team is required.' };

        const membersRes = await apiClient.get(`/api/team/members/${teamId}`);
        const membersData = membersRes?.data || {};
        if (!membersData?.success) {
          return { success: false, message: membersData?.message || 'Failed to load team members.' };
        }

        const resolvedMembers = await Promise.all(
          (membersData?.data?.members || []).map(async (member) => {
            const memberEmail = String(member?.email || '').toLowerCase();
            const memberUserId = String(member?.userId || '');
            if (!memberEmail || !memberUserId || memberUserId === String(userId)) return null;

            let pubData = {};
            try {
              const pubRes = await apiClient.get(`/api/user/public-key?email=${encodeURIComponent(memberEmail)}`);
              pubData = pubRes?.data || {};
            } catch {
              pubData = {};
            }
            if (!pubData?.success || !pubData?.data?.publicKey) return null;

            const importedPublicKey = await importPublicKeyBase64(pubData.data.publicKey);
            return {
              userId: memberUserId,
              importedPublicKey
            };
          })
        );

        const memberPublicKeys = new Map();
        const memberEncryptedFolderKeys = {};
        await Promise.all(
          resolvedMembers.filter(Boolean).map(async (member) => {
            memberPublicKeys.set(member.userId, member.importedPublicKey);
            memberEncryptedFolderKeys[member.userId] = await wrapDataKeyAsymmetric(folderKey, member.importedPublicKey);
          })
        );

        if (!Object.keys(memberEncryptedFolderKeys).length) {
          return { success: false, message: 'No team members with vault keys are available for sharing.' };
        }

        const response = await apiClient.post(`/api/folder/share-team/${folderId}`, {
          teamId,
          memberEncryptedFolderKeys,
          role: 'viewer',
          validityExpiresAt,
          message,
          ownerUserId: userId
        }, {
          params: { ownerUserId: userId },
          ...getAdminEscrowVerifiedRequestConfig()
        });

        if (!response?.data?.success) {
          return { success: false, message: response?.data?.message || 'Failed to share folder with team.' };
        }

        const passwordQueue = [...ownedPasswordsInTree];
        const teamWorker = async () => {
          while (passwordQueue.length > 0) {
            const passwordEntry = passwordQueue.shift();
            const passwordId = String(passwordEntry?._id || '').trim();
            if (!passwordId) continue;

            try {
              const passwordDataKey = await unwrapDataKeyFromEscrowPem(passwordEntry, escrowSessionPrivateKey);
              const memberEncryptedEntries = await Promise.all(
                [...memberPublicKeys.entries()].map(async ([memberUserId, memberPublicKey]) => {
                  const encryptedKey = await wrapDataKeyAsymmetric(passwordDataKey, memberPublicKey);
                  return [memberUserId, encryptedKey];
                })
              );
              const memberEncryptedKeys = Object.fromEntries(memberEncryptedEntries.filter(Boolean));

              if (!Object.keys(memberEncryptedKeys).length) {
                failedPasswords += 1;
                continue;
              }

              const passwordShareRes = await apiClient.post(`/api/password/share-team/${passwordId}`, {
                teamId,
                memberEncryptedKeys,
                validityExpiresAt,
                message,
                ownerUserId: userId
              }, {
                params: { ownerUserId: userId },
                ...getAdminEscrowVerifiedRequestConfig()
              });

              if (passwordShareRes?.data?.success) {
                sharedPasswords += 1;
              } else {
                failedPasswords += 1;
              }
            } catch {
              failedPasswords += 1;
            }
          }
        };

        await Promise.all(
          Array.from({ length: Math.min(PASSWORD_SHARE_CONCURRENCY, passwordQueue.length) }, () => teamWorker())
        );
      } else {
        const email = String(payload?.email || '').trim().toLowerCase();
        if (!email) return { success: false, message: 'Recipient email is required.' };

        let pubData = {};
        try {
          const pubRes = await apiClient.get(`/api/user/public-key?email=${encodeURIComponent(email)}`);
          pubData = pubRes?.data || {};
        } catch (error) {
          const status = Number(error?.response?.status || 0);
          if (status === 401) {
            return { success: false, message: 'Session expired. Please sign in again.' };
          }
          pubData = error?.response?.data || {};
        }

        if (!pubData?.success || !pubData?.data?.publicKey || !pubData?.data?.userId) {
          return { success: false, message: pubData?.message || 'Failed to fetch recipient key.' };
        }

        const recipientPublicKey = await importPublicKeyBase64(pubData.data.publicKey);
        const encryptedFolderKey = await wrapDataKeyAsymmetric(folderKey, recipientPublicKey);

        const response = await apiClient.post(`/api/folder/share/${folderId}`, {
          targetUserId: pubData.data.userId,
          encryptedFolderKey,
          role: 'viewer',
          validityExpiresAt,
          message,
          ownerUserId: userId
        }, {
          params: { ownerUserId: userId },
          ...getAdminEscrowVerifiedRequestConfig()
        });

        if (!response?.data?.success) {
          return { success: false, message: response?.data?.message || 'Failed to share folder.' };
        }

        const passwordQueue = [...ownedPasswordsInTree];
        const userWorker = async () => {
          while (passwordQueue.length > 0) {
            const passwordEntry = passwordQueue.shift();
            const passwordId = String(passwordEntry?._id || '').trim();
            if (!passwordId) continue;

            try {
              const passwordDataKey = await unwrapDataKeyFromEscrowPem(passwordEntry, escrowSessionPrivateKey);
              const encryptedKeyForTarget = await wrapDataKeyAsymmetric(passwordDataKey, recipientPublicKey);

              const passwordShareRes = await apiClient.post(`/api/password/share/${passwordId}`, {
                targetUserId: pubData.data.userId,
                encryptedKeyForTarget,
                validityExpiresAt,
                message,
                ownerUserId: userId
              }, {
                params: { ownerUserId: userId },
                ...getAdminEscrowVerifiedRequestConfig()
              });

              if (passwordShareRes?.data?.success) {
                sharedPasswords += 1;
              } else {
                failedPasswords += 1;
              }
            } catch {
              failedPasswords += 1;
            }
          }
        };

        await Promise.all(
          Array.from({ length: Math.min(PASSWORD_SHARE_CONCURRENCY, passwordQueue.length) }, () => userWorker())
        );
      }

      Promise.resolve(loadVaultData({ silent: true })).catch(() => {});

      if (!ownedPasswordsInTree.length) {
        return { success: true, message: 'Folder and subfolders shared successfully.' };
      }

      if (failedPasswords === 0) {
        return { success: true, message: `Folder, subfolders, and ${sharedPasswords} internal password(s) shared successfully.` };
      }

      return {
        success: true,
        message: `Folder/subfolders shared. Password sharing: ${sharedPasswords} succeeded, ${failedPasswords} failed.`
      };
    } catch (err) {
      return { success: false, message: normalizeAdminVaultError(err?.response?.data?.message || err?.message || 'Failed to share folder.') };
    }
  };

  const closeFolderAccessDialog = () => {
    setFolderAccessOpen(false);
    setFolderAccessTarget(null);
    setFolderAccessRecipients([]);
    setFolderAccessLoading(false);
    setFolderAccessError('');
    setRevokingFolderAccessUserId('');
  };

  const revokeFolderRecipientAccess = async (recipientUserId) => {
    if (!hasEscrowSession) {
      setFolderAccessError('Unlock admin escrow session to manage folder access.');
      return;
    }

    const folderId = String(folderAccessTarget?._id || folderAccessTarget?.id || '');
    const targetUserId = String(recipientUserId || '').trim();
    if (!folderId || !targetUserId) return;

    setRevokingFolderAccessUserId(targetUserId);
    setFolderAccessError('');

    try {
      const response = await apiClient.delete(`/api/folder/access/${folderId}/${targetUserId}`, {
        params: { ownerUserId: userId },
        ...getAdminEscrowVerifiedRequestConfig()
      });

      if (!response.data?.success) {
        throw new Error(response.data?.message || 'Failed to revoke access');
      }

      setFolderAccessRecipients((prev) => prev.filter((item) => String(item?.userId) !== targetUserId));
      showVaultNotice(response.data?.message || 'Folder access revoked successfully.', 'success');
      await loadVaultData({ silent: true });
    } catch (err) {
      const message = normalizeAdminVaultError(err?.response?.data?.message || err?.message || 'Failed to revoke folder access');
      setFolderAccessError(message);
      showVaultNotice(message, 'error');
    } finally {
      setRevokingFolderAccessUserId('');
    }
  };

  const confirmDeleteFolder = async () => {
    if (!confirmDeleteFolderId) return;
    try {
      // If deleteContents is true, delete all contained items (move passwords to trash, delete subfolders)
      await apiClient.delete(`/api/admin/users/${userId}/folders/${confirmDeleteFolderId}?deleteContents=${deleteContents}`, getAdminEscrowVerifiedRequestConfig());
      setConfirmDeleteFolderId(null);
      setDeleteContents(false);
      await loadVaultData({ silent: true });
    } catch (err) {
      setError(normalizeAdminVaultError(err?.response?.data?.message || 'Failed to delete folder'));
      setConfirmDeleteFolderId(null);
      setDeleteContents(false);
    }
  };

  const processImportCsvFile = async (file) => {
    if (!file) return;

    try {
      const csvText = await file.text();
      const table = parsePasswordCsvTable(csvText);
      if (!table.rows.length) {
        setError('Invalid CSV format or empty file.');
        return;
      }

      setError('');
      setCsvHeaders(table.headers);
      setCsvRows(table.rows);
      setCsvMapping(table.suggestedMapping);
      setCsvDialogOpen(true);
    } catch (err) {
      setError(normalizeAdminVaultError(err?.message || 'Failed to import CSV.'));
    }
  };

  const handleImportCsv = async (event) => {
    const file = event?.target?.files?.[0];
    if (event?.target) {
      event.target.value = '';
    }
    if (!file) return;

    if (!hasEscrowSession) {
      requestEscrowForFolderOperation('import CSV into this vault', async () => {
        await processImportCsvFile(file);
      });
      return;
    }

    await processImportCsvFile(file);
  };

  const handleCsvMappingChange = (columnIndex, value) => {
    setCsvMapping((prev) => ({ ...prev, [columnIndex]: value }));
  };

  const normalizeFolderName = (value) => String(value || '').trim();

  const isValidFolderName = (value) => {
    const folderName = normalizeFolderName(value);
    return folderName.length > 0 && folderName.length <= 120;
  };

  const ensureAdminFolderId = async (folderName, folderCache) => {
    const normalized = normalizeFolderName(folderName);
    if (!normalized) return null;

    if (!isValidFolderName(normalized)) {
      throw new Error('Folder name must be between 1 and 120 characters.');
    }

    const key = normalized.toLowerCase();
    if (folderCache[key]) return folderCache[key];

    const existing = (folders || []).find((folder) => String(folder?.title || '').trim().toLowerCase() === key && !folder?.parentId);
    if (existing?._id) {
      folderCache[key] = existing._id;
      return existing._id;
    }

    if (!hasEscrowSession) {
      throw new Error('Unlock admin escrow session to create folders during CSV import.');
    }

    const createRes = await apiClient.post(`/api/admin/users/${userId}/folders`, {
      title: normalized,
      parentId: null
    }, getAdminEscrowVerifiedRequestConfig());

    const createdId = createRes?.data?.data?._id;
    if (createRes?.data?.success && createdId) {
      folderCache[key] = createdId;
      return createdId;
    }

    const refreshed = await apiClient.get(`/api/admin/users/${userId}/folders`);
    const refreshedFolders = Array.isArray(refreshed?.data?.data) ? refreshed.data.data : [];
    const found = refreshedFolders.find((folder) => String(folder?.title || '').trim().toLowerCase() === key && !folder?.parentId);
    if (found?._id) {
      folderCache[key] = found._id;
      return found._id;
    }

    return null;
  };

  const handleConfirmCsvImport = async (validRowIndexes = null) => {
    const selectedRows = Array.isArray(validRowIndexes)
      ? csvRows.filter((_, index) => validRowIndexes.includes(index))
      : csvRows;
    const entries = mapPasswordCsvRows({ headers: csvHeaders, rows: selectedRows, mapping: csvMapping });

    if (!entries.length) {
      setImportNotice({ open: true, message: 'No valid entries found after applying mapping.', severity: 'error' });
      return;
    }

    setCsvImporting(true);
    let successCount = 0;
    let failureCount = 0;
    const folderCache = {};

    try {
      for (const entry of entries) {
        try {
          const folderId = entry?.folder ? await ensureAdminFolderId(entry.folder, folderCache) : null;
          const payload = { ...entry, folder: folderId || null };

          const result = await handleAdminPasswordSave({ mode: 'create', data: payload });
          if (result?.success) successCount += 1;
          else failureCount += 1;
        } catch {
          failureCount += 1;
        }
      }

      await loadVaultData({ silent: true });
      setCsvDialogOpen(false);
      setImportNotice({
        open: true,
        message: `CSV import complete. Success: ${successCount}, Failed: ${failureCount}`,
        severity: failureCount > 0 ? 'warning' : 'success'
      });
    } finally {
      setCsvImporting(false);
    }
  };

  const openCreatePasswordDialog = (folder = null) => {
    requestEscrowForFolderOperation('add passwords', () => {
      setPasswordFormTargetId(null);
      const folderPath = folder ? folderPathMap.idToPath.get(String(folder._id || folder.id || '')) : null;
      setPasswordFormInitialData(folderPath ? { folder: folderPath } : null);
      setPasswordFormOpen(true);
    });
  };

  const handleFolderBack = () => {
    if (!selectedFolder) return;
    if (!selectedFolder.parentId) {
      setSelectedFolder(null);
      return;
    }
    const parent = folders.find((folder) => String(folder._id) === String(selectedFolder.parentId));
    setSelectedFolder(parent || null);
  };

  const softDeletePassword = async (passwordId) => {
    try {
      await apiClient.delete(`/api/admin/users/${userId}/passwords/${passwordId}`, getAdminEscrowVerifiedRequestConfig());
      if (selectedPassword && String(selectedPassword._id) === String(passwordId)) {
        setSelectedPassword(null);
        setDrawerPassword(null);
      }
      await loadVaultData({ silent: true });
    } catch (err) {
      setError(normalizeAdminVaultError(err?.response?.data?.message || 'Failed to delete password'));
    }
  };

  const restorePasswordFromTrash = async (passwordId) => {
    try {
      await apiClient.patch(`/api/admin/users/${userId}/passwords/${passwordId}/restore`, {}, getAdminEscrowVerifiedRequestConfig());
      if (selectedTrashPassword && String(selectedTrashPassword._id) === String(passwordId)) {
        setSelectedTrashPassword(null);
        setDrawerTrashPassword(null);
      }
      await loadVaultData({ silent: true });
    } catch (err) {
      setError(normalizeAdminVaultError(err?.response?.data?.message || 'Failed to restore password'));
    }
  };

  const permanentlyDeletePasswordFromTrash = async (passwordId) => {
    try {
      await apiClient.delete(`/api/admin/users/${userId}/passwords/${passwordId}/permanent-delete`, getAdminEscrowVerifiedRequestConfig());
      if (selectedTrashPassword && String(selectedTrashPassword._id) === String(passwordId)) {
        setSelectedTrashPassword(null);
        setDrawerTrashPassword(null);
      }
      await loadVaultData({ silent: true });
    } catch (err) {
      setError(normalizeAdminVaultError(err?.response?.data?.message || 'Failed to permanently delete password'));
    }
  };

  const emptyAdminTrash = async () => {
    if (!filteredTrashPasswords.length) return;
    try {
      await Promise.all(filteredTrashPasswords.map((item) => apiClient.delete(`/api/admin/users/${userId}/passwords/${item._id}/permanent-delete`, getAdminEscrowVerifiedRequestConfig())));
      setSelectedTrashPassword(null);
      setDrawerTrashPassword(null);
      await loadVaultData({ silent: true });
    } catch (err) {
      setError(normalizeAdminVaultError(err?.response?.data?.message || 'Failed to empty trash'));
    }
  };

  const requestEmptyTrash = () => {
    if (!filteredTrashPasswords.length) return;

    if (hasEscrowSession) {
      setConfirmEmptyTrashOpen(true);
      return;
    }

    setPendingEscrowPassword(null);
    setPendingEscrowTarget('emptyTrash');
    setEscrowDialogOpen(true);
    setEscrowKeyInput('');
    setEscrowError('');
  };

  const logAdminPasswordView = async (password, source = 'drawer') => {
    const passwordId = password?._id || password?.id;
    if (!passwordId) return;
    if (adminViewedPasswordsSession.has(String(passwordId))) return;

    try {
      await apiClient.post(`/api/admin/users/${userId}/passwords/${passwordId}/view`, {
        source,
        escrowVerified: true
      });
      adminViewedPasswordsSession.add(String(passwordId));
    } catch {
      // Audit logging should not block drawer open flow.
    }
  };

  const openDecryptedPassword = async (password, privateKeyPem) => {
    const decryptedPayload = await decryptPasswordWithEscrowPem(password, privateKeyPem);
    setDrawerPassword({ ...password, ...decryptedPayload });
    setSelectedPassword(password);
    await logAdminPasswordView(password, 'drawer_active');
  };

  const openDecryptedTrashPassword = async (password, privateKeyPem) => {
    const decryptedPayload = await decryptPasswordWithEscrowPem(password, privateKeyPem);
    setSelectedPassword(null);
    setDrawerPassword(null);
    setSelectedTrashPassword(password);
    setDrawerTrashPassword({ ...password, ...decryptedPayload });
    await logAdminPasswordView(password, 'drawer_trash');
  };

  // Escrow gate: require key once per user vault session, then reuse it for entry opens.
  const handlePasswordClick = async (password) => {
    if (password?.isDeleted) {
      setSelectedPassword(null);
      setDrawerPassword(null);
      return;
    }

    if (!hasEscrowPayload(password)) {
      setSelectedPassword(password);
      setDrawerPassword(password);
      setError('This password entry does not have escrow recovery data yet. You can still manage metadata, but escrow unlock requires re-escrow.');
      return;
    }

    if (hasEscrowSession) {
      try {
        await openDecryptedPassword(password, escrowSessionPrivateKey);
        setEscrowError('');
        return;
      } catch (err) {
        setEscrowSessionPrivateKey('');
        setEscrowError(err?.message || 'Saved escrow key failed. Please unlock vault again.');
      }
    }

    setPendingEscrowPassword(password);
    setPendingEscrowTarget('active');
    setEscrowDialogOpen(true);
    setEscrowKeyInput('');
    if (!escrowError) {
      setEscrowError('');
    }
  };

  const handleTrashPasswordClick = async (password) => {
    if (!password?.isDeleted) return;

    if (!hasEscrowPayload(password)) {
      setError('This trash entry does not have escrow recovery data yet, so details cannot be opened in admin escrow mode.');
      return;
    }

    if (hasEscrowSession) {
      try {
        await openDecryptedTrashPassword(password, escrowSessionPrivateKey);
        setEscrowError('');
        return;
      } catch (err) {
        setEscrowSessionPrivateKey('');
        setEscrowError(err?.message || 'Saved escrow key failed. Please unlock vault again.');
      }
    }

    setPendingEscrowPassword(password);
    setPendingEscrowTarget('trash');
    setEscrowDialogOpen(true);
    setEscrowKeyInput('');
    if (!escrowError) {
      setEscrowError('');
    }
  };





  const resetEscrowPromptState = () => {
    setEscrowDialogOpen(false);
    setPendingEscrowPassword(null);
    setPendingEscrowTarget('active');
    setPendingEscrowActionLabel('');
    pendingEscrowActionRef.current = null;
    setEscrowError('');
  };

  const openEscrowUnlockPrompt = () => {
    setPendingEscrowPassword(null);
    setPendingEscrowTarget('active');
    setPendingEscrowActionLabel('');
    pendingEscrowActionRef.current = null;
    setEscrowError('');
    setEscrowDialogOpen(true);
  };

  const handleEscrowUnlockSubmit = async () => {
    setEscrowDecrypting(true);
    setEscrowError('');
    try {
      const keyPem = String(escrowKeyInput || '').trim();
      if (!keyPem) {
        throw new Error('Escrow private key is required');
      }

      if (pendingEscrowTarget === 'emptyTrash') {
        await importEscrowPrivateKey(keyPem);
        setEscrowSessionPrivateKey(keyPem);
        resetEscrowPromptState();
        setEscrowKeyInput('');
        setConfirmEmptyTrashOpen(true);
        return;
      }

      if (pendingEscrowTarget === 'folderAction') {
        const queuedAction = pendingEscrowActionRef.current;
        await importEscrowPrivateKey(keyPem);
        setEscrowSessionPrivateKey(keyPem);
        resetEscrowPromptState();
        setEscrowKeyInput('');
        if (typeof queuedAction === 'function') {
          await queuedAction();
        }
        return;
      }

      const targetPassword = pendingEscrowPassword;
      if (!targetPassword) {
        throw new Error('No password selected for escrow recovery');
      }

      if (pendingEscrowTarget === 'trash') {
        await openDecryptedTrashPassword(targetPassword, keyPem);
      } else {
        await openDecryptedPassword(targetPassword, keyPem);
      }
      setEscrowSessionPrivateKey(keyPem);
      resetEscrowPromptState();
      setEscrowKeyInput('');
    } catch (err) {
      setEscrowError(err.message || 'Failed to decrypt with escrow key.');
    } finally {
      setEscrowDecrypting(false);
    }
  };

  const shouldShowSection = (tabName) => !isMobile || activeTab === tabName;

  const closePasswordDrawer = () => {
    setSelectedPassword(null);
    setDrawerPassword(null);
    setPendingEscrowPassword(null);
    setEscrowDialogOpen(false);
    setEscrowKeyInput('');
    setEscrowDecrypting(false);
    setEscrowError('');
    setPendingEscrowTarget('active');
  };

    const buildAdminEscrowWritePayload = async (data, options = {}) => {
      const mode = String(options?.mode || 'create');
      const passwordId = options?.passwordId ? String(options.passwordId) : null;

      const resolveAdminFolderId = (folderInput) => {
        if (folderInput === null || folderInput === undefined || folderInput === '') {
          return { hasInput: false, folderId: null };
        }

        if (typeof folderInput === 'object') {
          const objectId = String(folderInput?._id || folderInput?.id || '').trim();
          if (objectId && /^[a-f0-9]{24}$/i.test(objectId)) {
            return { hasInput: true, folderId: objectId };
          }

          const titleOrPath = String(folderInput?.path || folderInput?.title || '').trim();
          if (titleOrPath) {
            if (folderPathMap?.pathToId?.has(titleOrPath)) {
              return { hasInput: true, folderId: String(folderPathMap.pathToId.get(titleOrPath)) };
            }

            const byTitle = (folders || []).find((item) => String(item?.title || '').trim() === titleOrPath);
            if (byTitle?._id || byTitle?.id) {
              return { hasInput: true, folderId: String(byTitle._id || byTitle.id) };
            }
          }

          return { hasInput: true, folderId: null };
        }

        const raw = String(folderInput || '').trim();
        if (!raw) return { hasInput: false, folderId: null };
        if (/^[a-f0-9]{24}$/i.test(raw)) return { hasInput: true, folderId: raw };

        if (folderPathMap?.pathToId?.has(raw)) {
          return { hasInput: true, folderId: String(folderPathMap.pathToId.get(raw)) };
        }

        const byIdOrTitle = (folders || []).find((item) => {
          const id = String(item?._id || item?.id || '');
          const title = String(item?.title || '').trim();
          return id === raw || title === raw;
        });

        return { hasInput: true, folderId: byIdOrTitle ? String(byIdOrTitle._id || byIdOrTitle.id) : null };
      };

      const normalizeAdminTagInputs = (tagInput) => {
        if (!Array.isArray(tagInput)) return [];

        return tagInput
          .map((tagItem) => {
            if (typeof tagItem === 'string') {
              const value = tagItem.trim();
              return value || null;
            }

            if (!tagItem || typeof tagItem !== 'object') {
              return null;
            }

            const id = String(tagItem?._id || tagItem?.id || '').trim();
            if (id) return id;

            const title = String(tagItem?.title || tagItem?.name || '').trim();
            return title || null;
          })
          .filter(Boolean);
      };

      const resolvedFolder = resolveAdminFolderId(data?.folder);
      if (resolvedFolder.hasInput && !resolvedFolder.folderId) {
        throw new Error('Invalid folder selection for this user vault.');
      }
      const normalizedTags = normalizeAdminTagInputs(data?.tags);

      if (mode === 'edit' && passwordId) {
        const existingEntry = passwords.find((entry) => String(entry?._id) === passwordId);
        if (!existingEntry) {
          throw new Error('Password not found in this vault. Please refresh and try again.');
        }

        if (!escrowSessionPrivateKey) {
          throw new Error('Unlock admin escrow session first to update this password.');
        }

        const plaintextPayload = buildPasswordEncryptionPayload(data || {});
        const existingDataKey = await unwrapDataKeyFromEscrowPem(existingEntry, escrowSessionPrivateKey);
        const encryptedPayload = await encryptPayloadWithDataKey(existingDataKey, plaintextPayload);

        return {
          title: data?.title,
          encryptedData: encryptedPayload.encryptedData,
          iv: encryptedPayload.iv,
          authTag: encryptedPayload.authTag,
          encryptedKeyForUser: existingEntry.encryptedKeyForUser,
          encryptedKeyForEscrow: existingEntry.encryptedKeyForEscrow,
          escrowKeyId: existingEntry.escrowKeyId || null,
          icon: data?.icon,
          color: data?.color,
          folder: resolvedFolder.hasInput ? resolvedFolder.folderId : null,
          tags: normalizedTags,
          isFavorite: data?.isFavorite,
          customFields: data?.customFields
        };
      }

      const escrowRes = await apiClient.get('/api/admin/escrow-status');
      const escrowConfig = escrowRes?.data?.data;

      if (!escrowConfig?.enabled || !escrowConfig?.publicKeyPem) {
        throw new Error('Admin escrow is not configured. Cannot encrypt password payload.');
      }

      let targetUserPublicKey = String(userInfo?.publicKey || '').trim();
      if (!targetUserPublicKey) {
        // Vault reset can regenerate keys after this page was loaded; refetch once before failing.
        const latestUserRes = await apiClient.get(`/api/admin/users/${userId}`);
        const latestUser = latestUserRes?.data?.data || null;
        setUserInfo(latestUser);
        targetUserPublicKey = String(latestUser?.publicKey || '').trim();
      }

      if (!targetUserPublicKey) {
        throw new Error('Please log in again and unlock your vault, then try again.');
      }

      const plaintextPayload = buildPasswordEncryptionPayload(data || {});

      const dataKey = await generateDataKey();
      const encryptedPayload = await encryptPayloadWithDataKey(dataKey, plaintextPayload);

      const escrowPublicKey = await importPublicKeyPem(escrowConfig.publicKeyPem);
      const userPublicKey = await importPublicKeyBase64(targetUserPublicKey);

      const encryptedKeyForEscrow = await wrapDataKeyAsymmetric(dataKey, escrowPublicKey);
      const encryptedKeyForUser = await wrapDataKeyAsymmetric(dataKey, userPublicKey);

      const resolvedFolderId = resolvedFolder.folderId;
      let folderMemberEncryptedKeys;

      if (resolvedFolderId) {
        const folderRes = await apiClient.get(`/api/admin/users/${userId}/folders/${resolvedFolderId}`);
        const folderData = folderRes?.data?.data;
        const activeShares = Array.isArray(folderData?.shares)
          ? folderData.shares.filter((share) => String(share?.userId || '') !== String(userId || ''))
          : [];

        if (activeShares.length > 0) {
          const shareEntries = await Promise.all(activeShares.map(async (share) => {
            const recipientUserId = String(share?.userId || '').trim();
            if (!recipientUserId) return null;

            const recipientRes = await apiClient.get(`/api/admin/users/${recipientUserId}`);
            const recipientPublicKeyB64 = String(recipientRes?.data?.data?.publicKey || '').trim();
            if (!recipientPublicKeyB64) {
              throw new Error(`Recipient ${recipientUserId} vault keys are not available.`);
            }

            const recipientPublicKey = await importPublicKeyBase64(recipientPublicKeyB64);
            const encryptedKey = await wrapDataKeyAsymmetric(dataKey, recipientPublicKey);
            return [recipientUserId, encryptedKey];
          }));

          folderMemberEncryptedKeys = Object.fromEntries(shareEntries.filter(Boolean));
        }
      }

      return {
        title: data?.title,
        encryptedData: encryptedPayload.encryptedData,
        iv: encryptedPayload.iv,
        authTag: encryptedPayload.authTag,
        encryptedKeyForUser,
        encryptedKeyForEscrow,
        escrowKeyId: escrowConfig.keyId || 'default-v1',
        icon: data?.icon,
        color: data?.color,
        folder: resolvedFolder.hasInput ? resolvedFolderId : null,
        tags: normalizedTags,
        isFavorite: data?.isFavorite,
        customFields: data?.customFields,
        folderMemberEncryptedKeys
      };
    };

    // Save handler for admin password create/update (escrow model)
    const handleAdminPasswordSave = async ({ mode, id, data }) => {
      try {
        let res;
        const payload = await buildAdminEscrowWritePayload(data, { mode, passwordId: id });

        if (mode === 'create') {
          res = await apiClient.post(`/api/admin/users/${userId}/passwords`, payload, getAdminEscrowVerifiedRequestConfig());
        } else if (mode === 'edit' && id) {
          res = await apiClient.patch(`/api/admin/users/${userId}/passwords/${id}`, payload, getAdminEscrowVerifiedRequestConfig());
        } else {
          return { success: false, message: 'Invalid save mode.' };
        }

        if (res.data?.success) {
          await loadVaultData({ silent: true });
          return { success: true, data: res.data.data };
        }

        return { success: false, message: res.data?.message || 'Failed to save password.' };
      } catch (err) {
        return { success: false, message: err?.response?.data?.message || err.message || 'Failed to save password.' };
      }
    };

  const handlePasswordFormSuccess = async () => {
    setPasswordFormOpen(false);
    setPasswordFormInitialData(null);
    setPasswordFormTargetId(null);
    await loadVaultData({ silent: true });
  };

  const handleAdminShareFromDrawer = async (passwordId, sharePayload) => {
    try {
      if (!passwordId) {
        return { success: false, message: 'Invalid password selection.' };
      }

      const ownerPassword = passwords.find((entry) => String(entry?._id) === String(passwordId));
      if (!ownerPassword) {
        return { success: false, message: 'Password not found in this vault.' };
      }

      if (!escrowSessionPrivateKey) {
        return { success: false, message: 'Unlock admin escrow session first to share this password.' };
      }

      const targetEmail = String(sharePayload?.email || '').trim().toLowerCase();
      if (!targetEmail) {
        return { success: false, message: 'Recipient email is required.' };
      }

      const pubKeyRes = await apiClient.get(`/api/user/public-key?email=${encodeURIComponent(targetEmail)}`);
      if (!pubKeyRes.data?.success) {
        return { success: false, message: pubKeyRes.data?.message || 'Failed to fetch recipient public key.' };
      }

      const { userId: targetUserId, publicKey: recipientPublicKeyB64 } = pubKeyRes.data.data || {};
      if (!targetUserId || !recipientPublicKeyB64) {
        return { success: false, message: 'Recipient vault keys are not available.' };
      }

      const dataKey = await unwrapDataKeyFromEscrowPem(ownerPassword, escrowSessionPrivateKey);
      const recipientPublicKey = await importPublicKeyBase64(recipientPublicKeyB64);
      const encryptedKeyForTarget = await wrapDataKeyAsymmetric(dataKey, recipientPublicKey);

      const response = await apiClient.post(`/api/admin/users/${userId}/passwords/${passwordId}/share`, {
        targetUserId,
        encryptedKeyForTarget,
        validityExpiresAt: sharePayload?.validityExpiresAt || null,
        message: String(sharePayload?.message || '').trim()
      }, getAdminEscrowVerifiedRequestConfig());

      if (!response.data?.success) {
        return { success: false, message: response.data?.message || 'Failed to share password.' };
      }

      await loadVaultData({ silent: true });
      return { success: true, message: response.data?.message || 'Password shared successfully.' };
    } catch (err) {
      return { success: false, message: normalizeAdminVaultError(err?.response?.data?.message || err?.message || 'Failed to share password.') };
    }
  };


  return (
    <div>
      <Box sx={{ p: { xs: 2, sm: 3 }, minHeight: 'calc(100vh - 64px)', bgcolor: 'background.default' }}>
        <Stack spacing={2}>
          <Stack direction={{ xs: 'row', sm: 'row' }} justifyContent="space-between" alignItems={{ xs: 'center', sm: 'flex-start' }} spacing={1.5}>
            <Box>
              <Typography variant="h4" sx={{ fontWeight: 700 }}>Admin User Vault</Typography>
              <Typography variant="body2" color="text.secondary">
                Manage folders and encrypted password records for a selected user.
              </Typography>
            </Box>
            <Stack direction="row" spacing={1} sx={{ width: 'auto', alignItems: 'center' }}>
              <Tooltip title="Back to user list">
                <IconButton
                  onClick={() => navigate('/secure/admin/manage-users')}
                  sx={{
                    display: { xs: 'inline-flex', sm: 'none' },
                    border: '1px solid',
                    borderColor: 'divider'
                  }}
                >
                  <ArrowBackIcon fontSize="small" />
                </IconButton>
              </Tooltip>
              <Button
                startIcon={<ArrowBackIcon />}
                variant="outlined"
                onClick={() => navigate('/secure/admin/manage-users')}
                sx={{
                  ...topActionButtonSx,
                  display: { xs: 'none', sm: 'inline-flex' },
                  borderColor: 'divider',
                  '&:hover': { borderColor: 'text.secondary', bgcolor: 'action.hover' }
                }}
              >
                Back
              </Button>
              <Tooltip title="Refresh vault">
                <IconButton
                  onClick={loadVaultData}
                  sx={{
                    display: { xs: 'inline-flex', sm: 'none' },
                    bgcolor: 'primary.main',
                    color: 'primary.contrastText',
                    '&:hover': { bgcolor: 'primary.dark' }
                  }}
                >
                  <RefreshIcon fontSize="small" />
                </IconButton>
              </Tooltip>
              <Button
                startIcon={<RefreshIcon />}
                variant="contained"
                onClick={loadVaultData}
                sx={{
                  ...topActionButtonSx,
                  display: { xs: 'none', sm: 'inline-flex' },
                  bgcolor: 'primary.main',
                  '&:hover': { bgcolor: 'primary.dark' }
                }}
              >
                Refresh
              </Button>
            </Stack>
          </Stack>

          {userInfo ? (
            <Paper
              sx={{
                p: 2,
                borderRadius: 3,
                border: '1px solid',
                borderColor: 'primary.light',
                background: (theme) => `linear-gradient(135deg, ${theme.palette.primary.light}22, ${theme.palette.background.paper})`
              }}
            >
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ xs: 'flex-start', sm: 'center' }} justifyContent="space-between">
                <Stack direction="row" spacing={1.25} alignItems="center" sx={{ minWidth: 0 }}>
                  <Avatar sx={{ bgcolor: 'primary.main', color: 'primary.contrastText' }}>
                    <PersonOutlineIcon />
                  </Avatar>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="overline" sx={{ color: 'primary.dark', fontWeight: 800, letterSpacing: 0.6 }}>
                      Target User
                    </Typography>
                    <Typography variant="h6" sx={{ fontWeight: 800, lineHeight: 1.2 }}>
                      {userInfo.firstname} {userInfo.lastname}
                    </Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ wordBreak: 'break-word' }}>
                      {userInfo.email}
                    </Typography>
                  </Box>
                </Stack>
                <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap">
                  <Chip size="small" label={`Role: ${userInfo.role}`} color="primary" variant="outlined" />
                  <Chip size="small" label={userInfo.isActive ? 'Active' : 'Inactive'} color={userInfo.isActive ? 'success' : 'default'} />
                  <Chip size="small" label={userInfo.isDeleted ? 'Deleted' : 'Not Deleted'} color={userInfo.isDeleted ? 'error' : 'default'} variant={userInfo.isDeleted ? 'filled' : 'outlined'} />
                </Stack>
              </Stack>
            </Paper>
          ) : null}

          {error ? <Alert severity="error" onClose={() => setError('')}>{error}</Alert> : null}

          {/* Escrow unlock warning removed as per user request */}

          {!loading ? (
            <Paper sx={{ display: { xs: 'block', sm: 'none' }, p: 0.5, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
              <Tabs
                value={activeTab}
                onChange={(_, value) => setActiveTab(value)}
                variant="fullWidth"
                sx={{ minHeight: 42 }}
              >
                <Tab label="Passwords" value="passwords" sx={{ minHeight: 42, textTransform: 'none' }} />
                <Tab label="Folders" value="folders" sx={{ minHeight: 42, textTransform: 'none' }} />
                <Tab label="Tags" value="tags" sx={{ minHeight: 42, textTransform: 'none' }} />
                <Tab label="Trash" value="trash" sx={{ minHeight: 42, textTransform: 'none' }} />
              </Tabs>
            </Paper>
          ) : null}

          {loading ? (
            <Paper sx={{ p: 2, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
                <Skeleton variant="text" width={120} height={40} />
                <Skeleton variant="rectangular" width={200} height={40} sx={{ borderRadius: 2 }} />
              </Stack>
              <Divider sx={{ mb: 2 }} />
              {[...Array(5)].map((_, i) => (
                <Stack key={i} direction="row" spacing={2} alignItems="center" sx={{ mb: 2 }}>
                  <Skeleton variant="circular" width={40} height={40} />
                  <Skeleton variant="text" width="30%" />
                  <Skeleton variant="text" width="20%" sx={{ ml: 'auto' }} />
                </Stack>
              ))}
            </Paper>
          ) : (
            <>
              {shouldShowSection('passwords') ? (
              <Paper sx={{ p: 2, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
                <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ xs: 'stretch', sm: 'center' }} spacing={1.5}>
                  <Typography variant="h6" sx={{ fontWeight: 700 }}>Passwords</Typography>
                  <Stack direction="row" spacing={1} alignItems="center" sx={{ width: { xs: '100%', sm: 'auto' } }}>
                    <TextField
                      size="small"
                      label="Search Passwords"
                      placeholder="Search passwords"
                      value={passwordSearch}
                      onChange={(e) => setPasswordSearch(e.target.value)}
                      sx={{ ...searchFieldSx, flex: 1, minWidth: 0 }}
                      InputProps={{
                        startAdornment: (
                          <InputAdornment position="start">
                            <SearchIcon fontSize="small" color="action" />
                          </InputAdornment>
                        )
                      }}
                    />
                    <Stack direction="row" spacing={0.5} sx={{ display: { xs: 'inline-flex', sm: 'none' } }}>
                      <Tooltip title="Add password">
                        <IconButton color="primary" onClick={openCreatePasswordDialog} sx={{ border: '1px solid', borderColor: 'divider' }}>
                          <AddIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                      <Tooltip title="Import CSV">
                        <IconButton component="label" sx={{ border: '1px solid', borderColor: 'divider' }}>
                          <FileUploadIcon fontSize="small" />
                          <input type="file" hidden accept=".csv" onChange={handleImportCsv} />
                        </IconButton>
                      </Tooltip>
                    </Stack>
                    <Button variant="contained" startIcon={<AddIcon />} onClick={openCreatePasswordDialog} sx={{ ...createButtonSx, display: { xs: 'none', sm: 'inline-flex' } }}>Add Password</Button>
                    <Button component="label" variant="outlined" startIcon={<FileUploadIcon />} sx={{ ...createButtonSx, bgcolor: 'background.paper', display: { xs: 'none', sm: 'inline-flex' } }}>
                      Import CSV
                      <input type="file" hidden accept=".csv" onChange={handleImportCsv} />
                    </Button>
                  </Stack>
                </Stack>
                <Typography variant="caption" color="text.secondary">
                  Click a password to open drawer view. Use Edit in drawer to open the admin escrow edit flow.
                </Typography>
                <Divider sx={{ my: 1.5 }} />

                {filteredPasswords.length > 0 ? (
                  <Card sx={{ borderRadius: 3, boxShadow: '0 4px 20px rgba(0,0,0,0.08)', overflow: 'hidden' }}>
                    <CardContent sx={{ p: 0, '&:last-child': { pb: 0 } }}>
                      <PasswordList passwords={pagedRootPasswords} onPasswordClick={handlePasswordClick} />
                    </CardContent>
                  </Card>
                ) : (
                  <Box sx={{ py: 4, textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                    <CachedSvg src={boxSvg} sx={{ width: 120, height: 120, mb: 1.5 }} alt="No passwords" />
                    <Typography color="text.secondary">No passwords match your search</Typography>
                  </Box>
                )}

                {filteredPasswords.length > PAGE_SIZE ? (
                  <Stack direction="row" spacing={1} justifyContent="flex-end" alignItems="center" sx={{ mt: 1 }}>
                    <Typography variant="caption" color="text.secondary">
                      Page {rootPasswordPage} of {Math.max(1, Math.ceil(filteredPasswords.length / PAGE_SIZE))}
                    </Typography>
                    <Button
                      size={isMobile ? 'medium' : 'small'}
                      variant="outlined"
                      sx={paginationButtonSx}
                      disabled={rootPasswordPage <= 1}
                      onClick={() => setRootPasswordPage((prev) => Math.max(1, prev - 1))}
                    >
                      Previous
                    </Button>
                    <Button
                      size={isMobile ? 'medium' : 'small'}
                      variant="contained"
                      sx={paginationButtonSx}
                      disabled={rootPasswordPage >= Math.max(1, Math.ceil(filteredPasswords.length / PAGE_SIZE))}
                      onClick={() => setRootPasswordPage((prev) => Math.min(Math.max(1, Math.ceil(filteredPasswords.length / PAGE_SIZE)), prev + 1))}
                    >
                      Next
                    </Button>
                  </Stack>
                ) : null}
              </Paper>
              ) : null}

              {shouldShowSection('folders') ? (
              <Paper sx={{ p: 2, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
                {selectedFolder ? (
                  <Stack spacing={1.25}>
                    <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1.25}>
                      <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
                        <IconButton onClick={handleFolderBack} size="small" sx={{ border: '1px solid', borderColor: 'divider' }}>
                          <ArrowBackIcon fontSize="small" />
                        </IconButton>
                        <Breadcrumbs separator={<NavigateNextIcon fontSize="small" />} sx={{ minWidth: 0 }}>
                          <Link
                            component="button"
                            variant="body2"
                            underline="hover"
                            color="text.secondary"
                            sx={{ display: 'flex', alignItems: 'center' }}
                            onClick={() => setSelectedFolder(null)}
                          >
                            <HomeIcon sx={{ mr: 0.5 }} fontSize="inherit" />
                            Folders
                          </Link>
                          {mobileFolderBreadcrumbs.map((entry, index) => {
                            if (entry.type === 'ellipsis') {
                              return (
                                <Typography key={entry.id} variant="body2" color="text.secondary" sx={{ fontWeight: 600 }}>
                                  ...
                                </Typography>
                              );
                            }

                            const crumb = entry.crumb;
                            const isCurrent = index === mobileFolderBreadcrumbs.length - 1;
                            return (
                              <Link
                                key={crumb._id}
                                component="button"
                                variant="body2"
                                underline="hover"
                                color={isCurrent ? 'text.primary' : 'text.secondary'}
                                sx={{
                                  fontWeight: isCurrent ? 700 : 500,
                                  maxWidth: { xs: 120, sm: 'none' },
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap'
                                }}
                                onClick={() => {
                                  if (!isCurrent) setSelectedFolder(crumb);
                                }}
                              >
                                {crumb.title}
                              </Link>
                            );
                          })}
                        </Breadcrumbs>
                      </Stack>
                      <Stack direction="row" spacing={1} alignItems="center" sx={{ width: { xs: '100%', sm: 'auto' }, justifyContent: { xs: 'flex-end', sm: 'flex-start' } }}>
                        <Stack direction="row" spacing={0.5} sx={{ display: { xs: 'inline-flex', sm: 'none' } }}>
                          <Tooltip title="Add subfolder">
                            <IconButton onClick={() => openCreateFolderDialog(String(selectedFolder._id))} sx={{ border: '1px solid', borderColor: 'divider' }}>
                              <AddIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                          <Tooltip title="Add password">
                            <IconButton onClick={() => openCreatePasswordDialog(selectedFolder)} sx={{ border: '1px solid', borderColor: 'divider' }}>
                              <AddIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                          <Tooltip title="Import CSV">
                            <IconButton component="label" sx={{ border: '1px solid', borderColor: 'divider' }}>
                              <FileUploadIcon fontSize="small" />
                              <input type="file" hidden accept=".csv" onChange={handleImportCsv} />
                            </IconButton>
                          </Tooltip>
                        </Stack>
                        <Button variant="contained" startIcon={<AddIcon />} onClick={() => openCreateFolderDialog(String(selectedFolder._id))} sx={{ ...createButtonSx, display: { xs: 'none', sm: 'inline-flex' } }}>Add Subfolder</Button>
                        <Button variant="contained" startIcon={<AddIcon />} onClick={() => openCreatePasswordDialog(selectedFolder)} sx={{ ...createButtonSx, display: { xs: 'none', sm: 'inline-flex' } }}>Add Password</Button>
                        <Button component="label" variant="outlined" startIcon={<FileUploadIcon />} sx={{ ...createButtonSx, bgcolor: 'background.paper', display: { xs: 'none', sm: 'inline-flex' } }}>
                          Import CSV
                          <input type="file" hidden accept=".csv" onChange={handleImportCsv} />
                        </Button>
                      </Stack>
                    </Stack>

                    {folderListItems.length > 0 ? (
                      <Card sx={{ mt: 0.5, borderRadius: 3, boxShadow: '0 4px 20px rgba(0,0,0,0.08)', overflow: 'hidden' }}>
                        <CardContent sx={{ p: 0, '&:last-child': { pb: 0 } }}>
                          <FolderList
                            folders={pagedDetailFolders}
                            compactRows
                            onFolderClick={(folder) => {
                              const target = folders.find((candidate) => String(candidate._id) === String(folder.id || folder._id));
                              if (target) setSelectedFolder(target);
                            }}
                            onEdit={(folderId) => {
                              const target = folders.find((folder) => String(folder._id) === String(folderId));
                              if (target) openEditFolderDialog(target);
                            }}
                            onDelete={(folderId) => deleteFolder(folderId)}
                            onShare={(folderItem) => openFolderShareDialog(folderItem)}
                            onManageAccess={(folderItem) => openFolderAccessDialog(folderItem)}
                          />
                        </CardContent>
                      </Card>
                    ) : null}

                    {folderListItems.length > PAGE_SIZE ? (
                      <Stack direction="row" spacing={1} justifyContent="flex-end" alignItems="center">
                        <Typography variant="caption" color="text.secondary">
                          Page {detailFolderPage} of {Math.max(1, Math.ceil(folderListItems.length / PAGE_SIZE))}
                        </Typography>
                        <Button
                          size={isMobile ? 'medium' : 'small'}
                          variant="outlined"
                          sx={paginationButtonSx}
                          disabled={detailFolderPage <= 1}
                          onClick={() => setDetailFolderPage((prev) => Math.max(1, prev - 1))}
                        >
                          Previous
                        </Button>
                        <Button
                          size={isMobile ? 'medium' : 'small'}
                          variant="contained"
                          sx={paginationButtonSx}
                          disabled={detailFolderPage >= Math.max(1, Math.ceil(folderListItems.length / PAGE_SIZE))}
                          onClick={() => setDetailFolderPage((prev) => Math.min(Math.max(1, Math.ceil(folderListItems.length / PAGE_SIZE)), prev + 1))}
                        >
                          Next
                        </Button>
                      </Stack>
                    ) : null}

                    {folderDetailPasswords.length > 0 ? (
                      <Card sx={{ borderRadius: 3, boxShadow: '0 4px 20px rgba(0,0,0,0.08)', overflow: 'hidden' }}>
                        <CardContent sx={{ p: 0, '&:last-child': { pb: 0 } }}>
                          <PasswordList passwords={pagedDetailPasswords} onPasswordClick={handlePasswordClick} />
                        </CardContent>
                      </Card>
                    ) : null}

                    {folderDetailPasswords.length > PAGE_SIZE ? (
                      <Stack direction="row" spacing={1} justifyContent="flex-end" alignItems="center">
                        <Typography variant="caption" color="text.secondary">
                          Page {detailPasswordPage} of {Math.max(1, Math.ceil(folderDetailPasswords.length / PAGE_SIZE))}
                        </Typography>
                        <Button
                          size={isMobile ? 'medium' : 'small'}
                          variant="outlined"
                          sx={paginationButtonSx}
                          disabled={detailPasswordPage <= 1}
                          onClick={() => setDetailPasswordPage((prev) => Math.max(1, prev - 1))}
                        >
                          Previous
                        </Button>
                        <Button
                          size={isMobile ? 'medium' : 'small'}
                          variant="contained"
                          sx={paginationButtonSx}
                          disabled={detailPasswordPage >= Math.max(1, Math.ceil(folderDetailPasswords.length / PAGE_SIZE))}
                          onClick={() => setDetailPasswordPage((prev) => Math.min(Math.max(1, Math.ceil(folderDetailPasswords.length / PAGE_SIZE)), prev + 1))}
                        >
                          Next
                        </Button>
                      </Stack>
                    ) : null}

                    {folderListItems.length === 0 && folderDetailPasswords.length === 0 ? (
                      <Box sx={{ py: 4, textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                        <CachedSvg src={boxSvg} sx={{ width: 120, height: 120, mb: 1.5 }} alt="No items" />
                        <Typography color="text.secondary">No items found in this folder</Typography>
                      </Box>
                    ) : null}
                  </Stack>
                ) : (
                  <>
                    <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ xs: 'stretch', sm: 'center' }} spacing={1.5}>
                      <Typography variant="h6" sx={{ fontWeight: 700 }}>Folders</Typography>
                      <Stack direction="row" spacing={1} alignItems="center" sx={{ width: { xs: '100%', sm: 'auto' } }}>
                        <TextField
                          size="small"
                          label="Search Folders"
                          placeholder="Search folders"
                          value={folderSearch}
                          onChange={(e) => setFolderSearch(e.target.value)}
                          sx={{ ...searchFieldSx, flex: 1, minWidth: 0 }}
                          InputProps={{
                            startAdornment: (
                              <InputAdornment position="start">
                                <SearchIcon fontSize="small" color="action" />
                              </InputAdornment>
                            )
                          }}
                        />
                        <Tooltip title="Add folder">
                          <IconButton sx={{ display: { xs: 'inline-flex', sm: 'none' }, border: '1px solid', borderColor: 'divider' }} onClick={() => openCreateFolderDialog('')}>
                            <AddIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                        <Button variant="contained" startIcon={<AddIcon />} onClick={() => openCreateFolderDialog('')} sx={{ ...createButtonSx, display: { xs: 'none', sm: 'inline-flex' } }}>Add Folder</Button>
                      </Stack>
                    </Stack>

                    {folderListItems.length > 0 ? (
                      <Card sx={{ mt: 1.5, borderRadius: 3, boxShadow: '0 4px 20px rgba(0,0,0,0.08)', overflow: 'hidden' }}>
                        <CardContent sx={{ p: 0, '&:last-child': { pb: 0 } }}>
                          <FolderList
                            folders={pagedRootFolders}
                            compactRows
                            onFolderClick={(folder) => {
                              const target = folders.find((candidate) => String(candidate._id) === String(folder.id || folder._id));
                              if (target) setSelectedFolder(target);
                            }}
                            onEdit={(folderId) => {
                              const target = folders.find((folder) => String(folder._id) === String(folderId));
                              if (target) openEditFolderDialog(target);
                            }}
                            onDelete={(folderId) => deleteFolder(folderId)}
                            onShare={(folderItem) => openFolderShareDialog(folderItem)}
                            onManageAccess={(folderItem) => openFolderAccessDialog(folderItem)}
                          />
                          <Dialog
                            open={Boolean(confirmDeleteFolderId)}
                            onClose={() => setConfirmDeleteFolderId(null)}
                            PaperProps={{ sx: { width: '100%', maxWidth: 400, overflow: 'hidden', borderRadius: 3 } }}
                          >
                            <DialogTitle sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', bgcolor: 'error.main', color: 'white' }}>
                              Delete Folder
                              <DeleteForeverIcon sx={{ color: 'white' }} />
                            </DialogTitle>
                            <DialogContent sx={{ mt: 2 }}>
                              <DialogContentText sx={{ color: 'text.primary', fontWeight: 500, mb: 2 }}>
                                Are you sure you want to delete
                                {(() => {
                                  const folder = folders.find(f => String(f._id) === String(confirmDeleteFolderId));
                                  return folder ? ` "${folder.title}"` : ' this folder';
                                })()}
                                ?
                              </DialogContentText>
                              <FormControlLabel
                                control={<Checkbox checked={deleteContents} onChange={e => setDeleteContents(e.target.checked)} color="error" />}
                                label={<Typography variant="body2">Delete all contained items</Typography>}
                              />
                            </DialogContent>
                            <DialogActions sx={{ px: 3, pb: 3 }}>
                              <Button onClick={() => setConfirmDeleteFolderId(null)} color="inherit">Cancel</Button>
                              <Button onClick={confirmDeleteFolder} color="error" variant="contained" autoFocus>
                                Delete
                              </Button>
                            </DialogActions>
                          </Dialog>
                        </CardContent>
                      </Card>
                    ) : (
                      <Box sx={{ py: 4, textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                        <CachedSvg src={folderSvg} sx={{ width: 120, height: 120, mb: 1.5 }} alt="No folders" />
                        <Typography color="text.secondary">No folders match your search</Typography>
                      </Box>
                    )}

                    {folderListItems.length > PAGE_SIZE ? (
                      <Stack direction="row" spacing={1} justifyContent="flex-end" alignItems="center" sx={{ mt: 1 }}>
                        <Typography variant="caption" color="text.secondary">
                          Page {rootFolderPage} of {Math.max(1, Math.ceil(folderListItems.length / PAGE_SIZE))}
                        </Typography>
                        <Button
                          size={isMobile ? 'medium' : 'small'}
                          variant="outlined"
                          sx={paginationButtonSx}
                          disabled={rootFolderPage <= 1}
                          onClick={() => setRootFolderPage((prev) => Math.max(1, prev - 1))}
                        >
                          Previous
                        </Button>
                        <Button
                          size={isMobile ? 'medium' : 'small'}
                          variant="contained"
                          sx={paginationButtonSx}
                          disabled={rootFolderPage >= Math.max(1, Math.ceil(folderListItems.length / PAGE_SIZE))}
                          onClick={() => setRootFolderPage((prev) => Math.min(Math.max(1, Math.ceil(folderListItems.length / PAGE_SIZE)), prev + 1))}
                        >
                          Next
                        </Button>
                      </Stack>
                    ) : null}
                  </>
                )}
              </Paper>
              ) : null}

            {shouldShowSection('tags') ? (
            <Paper sx={{ p: 2, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
              <Managetags
                refreshTrigger={lastMessage?.type}
                titleText="Manage Tags"
                tagsPath={`/api/admin/users/${userId}/tags`}
                passwordsPath={`/api/admin/users/${userId}/passwords`}
                onRequestCreateTag={() => {
                  if (hasEscrowSession) return true;
                  requestEscrowForFolderOperation('add tags', null);
                  return false;
                }}
                embeddedMode
                compactRows
                maxVisibleTags={5}
              />
            </Paper>
            ) : null}

            {shouldShowSection('trash') ? (
            <Paper sx={{ p: 2, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
              <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ xs: 'stretch', sm: 'center' }} spacing={1.5}>
                <Typography variant="h6" sx={{ fontWeight: 700 }}>Trash</Typography>
                <Stack direction="row" spacing={1} alignItems="center" sx={{ width: { xs: '100%', sm: 'auto' } }}>
                  <TextField
                    size="small"
                    label="Search Trash"
                    placeholder="Search deleted passwords"
                    value={trashSearch}
                    onChange={(e) => setTrashSearch(e.target.value)}
                    sx={{ ...searchFieldSx, flex: 1, minWidth: 0 }}
                    InputProps={{
                      startAdornment: (
                        <InputAdornment position="start">
                          <SearchIcon fontSize="small" color="action" />
                        </InputAdornment>
                      )
                    }}
                  />
                  <Tooltip title="Empty trash">
                    <IconButton
                      sx={{ display: { xs: 'inline-flex', sm: 'none' }, border: '1px solid', borderColor: 'error.main', color: 'error.main' }}
                      onClick={requestEmptyTrash}
                      disabled={filteredTrashPasswords.length === 0}
                    >
                      <DeleteSweepIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                  <Button
                    variant="contained"
                    color="error"
                    startIcon={<DeleteSweepIcon />}
                    onClick={requestEmptyTrash}
                    disabled={filteredTrashPasswords.length === 0}
                    sx={{ ...createButtonSx, display: { xs: 'none', sm: 'inline-flex' } }}
                  >
                    Empty Trash
                  </Button>
                </Stack>
              </Stack>
              <Divider sx={{ my: 1.5 }} />

              {filteredTrashPasswords.length > 0 ? (
                <Card sx={{ borderRadius: 3, boxShadow: '0 4px 20px rgba(0,0,0,0.08)', overflow: 'hidden' }}>
                  <CardContent sx={{ p: 0, '&:last-child': { pb: 0 } }}>
                    <List sx={{ py: 0 }}>
                      {pagedTrashPasswords.map((item, index) => (
                        <React.Fragment key={item._id}>
                          <ListItem
                            sx={{ py: 0.5, px: 2, '&:hover': { bgcolor: 'action.hover', cursor: 'pointer' } }}
                            onClick={() => handleTrashPasswordClick(item)}
                          >
                            <ListItemAvatar>
                              <Avatar sx={{ width: 30, height: 30, bgcolor: (theme) => theme.palette.action.hover, color: item.color || 'primary.main' }}>
                                {getIcon(item.icon)}
                              </Avatar>
                            </ListItemAvatar>
                            <ListItemText
                              primary={<Typography variant="body1" sx={{ fontWeight: 600 }}>{item.title}</Typography>}
                              secondary={<Typography variant="caption" color="text.secondary">Deleted: {formatDate(item.deletedAt, '')}</Typography>}
                            />
                          </ListItem>
                          {index < pagedTrashPasswords.length - 1 && <Divider component="li" variant="inset" />}
                        </React.Fragment>
                      ))}
                    </List>
                  </CardContent>
                </Card>
              ) : (
                <Box sx={{ py: 4, textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                  <CachedSvg src={trashSvg} sx={{ width: 120, height: 120, mb: 1.5 }} alt="Trash empty" />
                  <Typography color="text.secondary">No passwords in trash</Typography>
                </Box>
              )}

              {filteredTrashPasswords.length > PAGE_SIZE ? (
                <Stack direction="row" spacing={1} justifyContent="flex-end" alignItems="center" sx={{ mt: 1 }}>
                  <Typography variant="caption" color="text.secondary">
                    Page {trashPage} of {Math.max(1, Math.ceil(filteredTrashPasswords.length / PAGE_SIZE))}
                  </Typography>
                  <Button size={isMobile ? 'medium' : 'small'} variant="outlined" sx={paginationButtonSx} disabled={trashPage <= 1} onClick={() => setTrashPage((prev) => Math.max(1, prev - 1))}>
                    Previous
                  </Button>
                  <Button size={isMobile ? 'medium' : 'small'} variant="contained" sx={paginationButtonSx} disabled={trashPage >= Math.max(1, Math.ceil(filteredTrashPasswords.length / PAGE_SIZE))} onClick={() => setTrashPage((prev) => Math.min(Math.max(1, Math.ceil(filteredTrashPasswords.length / PAGE_SIZE)), prev + 1))}>
                    Next
                  </Button>
                </Stack>
              ) : null}
            </Paper>
            ) : null}
            </>
          )}
        </Stack>
      </Box>


      
      <PasswordDetailsDrawer
        open={Boolean(selectedPassword)}
        onClose={closePasswordDrawer}
        password={drawerPassword}
        forceOwnerView
        accessOwnerUserId={userId}
        onShare={handleAdminShareFromDrawer}
        onOperationNotice={({ message, severity }) => showVaultNotice(message, severity)}
        disableViewAudit
        isLoading={false}
        loadingText="Decrypting password..."
        onUpdate={handlePasswordFormSuccess}
        onDelete={softDeletePassword}
        onSave={handleAdminPasswordSave}
        onSaveStrategy="modern"
        editFolders={folders}
        editTags={tagOptions.map((title) => ({ title }))}
        editCreateFolderPath={`/api/admin/users/${userId}/folders`}
        editUploadAttachmentBase64PathBuilder={(passwordId) => `/api/admin/users/${userId}/passwords/${passwordId}/attachments/upload-base64`}
        editDeleteAttachmentPathBuilder={(passwordId, attachmentId) => `/api/admin/users/${userId}/passwords/${passwordId}/attachments/${attachmentId}`}
        editUpdatePasswordPathBuilder={(passwordId) => `/api/admin/users/${userId}/passwords/${passwordId}`}
        buildAttachmentUrl={(passwordId, attachmentId, inline) =>
          `${import.meta.env.VITE_API_URL}/api/admin/users/${userId}/passwords/${passwordId}/attachments/${attachmentId}${inline ? '?inline=true' : ''}`
        }
      />
      {/* Admin Escrow Recovery Prompt */}
      {isMobile ? (
        <Drawer
          anchor="bottom"
          open={escrowDialogOpen}
          onClose={resetEscrowPromptState}
          PaperProps={{
            sx: {
              borderRadius: '16px 16px 0 0',
              px: 2,
              pb: 3,
              pt: 1.25
            }
          }}
        >
          <Box sx={{ width: '100%', maxWidth: 720, mx: 'auto' }}>
            <Box sx={{ width: 40, height: 4, borderRadius: 999, bgcolor: 'action.disabled', mx: 'auto', mb: 1.25 }} />
            <Typography variant="h6" sx={{ fontWeight: 700, mb: 0.5 }}>
              Unlock escrow vault
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.25 }}>
              Local browser-only decryption
            </Typography>
            <Alert severity="info" icon={<SecurityOutlinedIcon fontSize="inherit" />} sx={{ mb: 1 }}>
              Your private key is used only in this browser session and is never sent to the server.
            </Alert>
            <DialogContentText sx={{ mb: 1 }}>
              {pendingEscrowTarget === 'folderAction'
                ? `Paste a PKCS#8 PEM private key to ${pendingEscrowActionLabel || 'continue this folder operation'}.`
                : 'Paste a PKCS#8 PEM private key once to unlock this user vault for this browser session.'}
            </DialogContentText>
            <TextField
              label="PKCS#8 PEM private key"
              fullWidth
              value={escrowKeyInput}
              onChange={e => setEscrowKeyInput(e.target.value)}
              disabled={escrowDecrypting}
              multiline
              minRows={3}
              maxRows={4}
              placeholder="-----BEGIN PRIVATE KEY-----"
              autoFocus
              InputProps={{
                sx: {
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
                  fontSize: 12,
                  bgcolor: 'background.default',
                  alignItems: 'flex-start'
                }
              }}
              helperText="Supported format: PKCS#8 PEM"
            />
            {escrowError && <Alert severity="error" sx={{ mt: 1 }}>{escrowError}</Alert>}
            <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
              <Button onClick={resetEscrowPromptState} disabled={escrowDecrypting} variant="outlined" sx={{ flex: 1, minHeight: 48 }}>
                Cancel
              </Button>
              <Button
                variant="contained"
                startIcon={escrowDecrypting ? <CircularProgress size={16} color="inherit" /> : <LockOpenRoundedIcon />}
                onClick={handleEscrowUnlockSubmit}
                disabled={escrowDecrypting || !escrowKeyInput}
                sx={{ flex: 1, minHeight: 48 }}
              >
                {escrowDecrypting ? 'Unlocking...' : 'Unlock vault'}
              </Button>
            </Stack>
          </Box>
        </Drawer>
      ) : (
        <Dialog
          open={escrowDialogOpen}
          onClose={resetEscrowPromptState}
          maxWidth="md"
          fullWidth
          PaperProps={{
            sx: (theme) => ({
              width: { xs: '96vw', sm: 760 },
              maxWidth: '96vw',
              borderRadius: 3,
              border: '1px solid',
              borderColor: theme.palette.mode === 'dark' ? 'rgba(255,255,255,0.14)' : 'rgba(15,23,42,0.12)',
              bgcolor: theme.palette.background.paper,
              overflow: 'hidden',
              boxShadow: theme.palette.mode === 'dark'
                ? '0 18px 44px rgba(0, 0, 0, 0.55)'
                : '0 18px 44px rgba(2, 6, 23, 0.16)'
            })
          }}
        >
          <DialogTitle
            sx={(theme) => ({
              py: 1.25,
              borderBottom: '1px solid',
              borderColor: theme.palette.divider,
              background: theme.palette.mode === 'dark'
                ? 'linear-gradient(135deg, rgba(30,136,229,0.26), rgba(30,41,59,0.82))'
                : 'linear-gradient(135deg, rgba(33,150,243,0.16), rgba(30,136,229,0.06))'
            })}
          >
            <Stack direction="row" spacing={1.25} alignItems="center">
              <Avatar sx={{ width: 30, height: 30, bgcolor: 'secondary.main', color: 'secondary.contrastText' }}>
                <VpnKeyOutlinedIcon sx={{ fontSize: 18 }} />
              </Avatar>
              <Box>
                <Typography variant="subtitle1" sx={{ fontWeight: 800, lineHeight: 1.15 }}>
                  Admin Escrow Vault Unlock
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Local browser-only decryption
                </Typography>
              </Box>
            </Stack>
          </DialogTitle>
          <DialogContent sx={{ pt: 1 }}>
            <Alert severity="info" icon={<SecurityOutlinedIcon fontSize="inherit" />} sx={{ mt: 1.25, mb: 1 }}>
              Your private key is used only in this browser session and is never sent to the server.
            </Alert>

            <DialogContentText sx={{ mb: 1.25 }}>
              {pendingEscrowTarget === 'folderAction'
                ? `Paste a PKCS#8 PEM private key to ${pendingEscrowActionLabel || 'continue this folder operation'}.`
                : 'Paste a PKCS#8 PEM private key once to unlock this user vault for this browser session.'}
            </DialogContentText>

            <TextField
              label="Escrow Private Key"
              fullWidth
              margin="normal"
              value={escrowKeyInput}
              onChange={e => setEscrowKeyInput(e.target.value)}
              disabled={escrowDecrypting}
              multiline
              minRows={4}
              maxRows={6}
              placeholder="-----BEGIN PRIVATE KEY-----"
              autoFocus
              InputProps={{
                sx: {
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
                  fontSize: 12,
                  bgcolor: 'background.default',
                  alignItems: 'flex-start'
                }
              }}
              helperText="Supported format: PKCS#8 PEM (BEGIN PRIVATE KEY)"
            />
            {escrowError && <Alert severity="error" sx={{ mt: 1 }}>{escrowError}</Alert>}
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 1.75, pt: 1, borderTop: '1px solid', borderColor: 'divider' }}>
            <Button onClick={resetEscrowPromptState} disabled={escrowDecrypting}>Cancel</Button>
            <Button
              variant="contained"
              startIcon={escrowDecrypting ? <CircularProgress size={16} color="inherit" /> : <LockOpenRoundedIcon />}
              onClick={handleEscrowUnlockSubmit}
              disabled={escrowDecrypting || !escrowKeyInput}
            >
              {escrowDecrypting ? 'Unlocking...' : 'Unlock Vault'}
            </Button>
          </DialogActions>
        </Dialog>
      )}



      <PasswordDetailsDrawer
        open={Boolean(selectedTrashPassword)}
        onClose={() => {
          setSelectedTrashPassword(null);
          setDrawerTrashPassword(null);
        }}
        password={drawerTrashPassword || selectedTrashPassword}
        forceOwnerView
        accessOwnerUserId={userId}
        onOperationNotice={({ message, severity }) => showVaultNotice(message, severity)}
        disableViewAudit
        customActions={(
          <>
            <Button
              variant="outlined"
              startIcon={<RestoreFromTrashIcon />}
              onClick={() => selectedTrashPassword?._id && restorePasswordFromTrash(selectedTrashPassword._id)}
              fullWidth
            >
              Restore
            </Button>
            <Button
              variant="outlined"
              color="error"
              startIcon={<DeleteForeverIcon />}
              onClick={() => selectedTrashPassword?._id && setConfirmTrashDeleteId(selectedTrashPassword._id)}
              fullWidth
            >
              Delete Forever
            </Button>
          </>
        )}
      />

      <Dialog
        open={Boolean(confirmTrashDeleteId)}
        onClose={() => setConfirmTrashDeleteId(null)}
        PaperProps={{ sx: { width: '100%', maxWidth: 400, overflow: 'hidden', borderRadius: 3 } }}
      >
        <DialogTitle sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', bgcolor: 'error.main', color: 'white' }}>
          Permanently Delete Password
          <DeleteForeverIcon sx={{ color: 'white' }} />
        </DialogTitle>
        <DialogContent sx={{ mt: 2 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <WarningAmberRoundedIcon color="warning" fontSize="small" />
            <DialogContentText sx={{ color: 'text.primary', fontWeight: 500, m: 0 }}>
              Are you sure you want to permanently delete this password from trash?
            </DialogContentText>
          </Box>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 3 }}>
          <Button onClick={() => setConfirmTrashDeleteId(null)}>Cancel</Button>
          <Button
            color="error"
            variant="contained"
            startIcon={<DeleteForeverIcon />}
            onClick={async () => {
              const id = confirmTrashDeleteId;
              setConfirmTrashDeleteId(null);
              if (id) {
                await permanentlyDeletePasswordFromTrash(id);
              }
            }}
          >
            Permanently Delete
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={confirmEmptyTrashOpen} onClose={() => setConfirmEmptyTrashOpen(false)}>
        <DialogTitle>Empty Trash</DialogTitle>
        <DialogContent>
          <DialogContentText>
            This will permanently delete all items in trash and cannot be undone.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmEmptyTrashOpen(false)}>Cancel</Button>
          <Button
            color="error"
            variant="contained"
            onClick={async () => {
              setConfirmEmptyTrashOpen(false);
              await emptyAdminTrash();
            }}
          >
            Permanently Delete
          </Button>
        </DialogActions>
      </Dialog>

      <PasswordForm
        open={passwordFormOpen}
        handleClose={() => {
          setPasswordFormOpen(false);
          setPasswordFormInitialData(null);
          setPasswordFormTargetId(null);
        }}
        initialData={passwordFormInitialData}
        onSave={handleAdminPasswordSave}
        onSaveStrategy="modern"
        onSuccess={handlePasswordFormSuccess}
        tags={tagOptions.map((title) => ({ title }))}
        folders={folders}
        createFolderPath={`/api/admin/users/${userId}/folders`}
        uploadAttachmentBase64PathBuilder={(passwordId) => `/api/admin/users/${userId}/passwords/${passwordId}/attachments/upload-base64`}
        deleteAttachmentPathBuilder={(passwordId, attachmentId) => `/api/admin/users/${userId}/passwords/${passwordId}/attachments/${attachmentId}`}
        updatePasswordPathBuilder={(passwordId) => `/api/admin/users/${userId}/passwords/${passwordId}`}
      />

      <FolderForm
        open={folderDialogOpen}
        handleClose={() => {
          setFolderDialogOpen(false);
          setFolderEditing(null);
        }}
        onSave={saveFolder}
        passwords={availablePasswordsForFolderForm}
        initialData={folderEditing}
      />

      <ShareForm
        open={shareFolderOpen}
        handleClose={closeFolderShareDialog}
        passwordTitle={String(shareTargetFolder?.title || selectedFolder?.title || 'Folder')}
        targetLabel="folder"
        teams={shareTeams}
        onSubmit={async (payload) => {
          const result = await handleAdminShareFolder(payload);
          showVaultNotice(
            result?.message || (result?.success ? 'Share request completed.' : 'Share request failed.'),
            result?.success ? 'success' : 'error'
          );
          if (result?.success) {
            closeFolderShareDialog();
          }
          return result;
        }}
      />

      <Dialog
        open={folderAccessOpen}
        onClose={closeFolderAccessDialog}
        PaperProps={{ sx: { width: '100%', maxWidth: 560 } }}
      >
        <DialogTitle
          sx={{
            pb: 1.25,
            bgcolor: alpha(theme.palette.primary.main, theme.palette.mode === 'dark' ? 0.24 : 0.1),
            borderBottom: '1px solid',
            borderBottomColor: alpha(theme.palette.primary.main, theme.palette.mode === 'dark' ? 0.35 : 0.2)
          }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1.5 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, minWidth: 0 }}>
              <Box
                sx={{
                  width: 34,
                  height: 34,
                  borderRadius: '50%',
                  display: 'grid',
                  placeItems: 'center',
                  bgcolor: alpha(theme.palette.primary.main, 0.14),
                  color: 'primary.main'
                }}
              >
                <GroupIcon fontSize="small" />
              </Box>
              <Box sx={{ minWidth: 0 }}>
                <Typography variant="h6" sx={{ fontWeight: 700, lineHeight: 1.2 }}>
                  Manage Access
                </Typography>
                <Typography variant="body2" color="text.secondary" noWrap>
                  {String(folderAccessTarget?.title || 'Folder')}
                </Typography>
              </Box>
            </Box>
            <Chip
              size="small"
              label={`${folderAccessRecipients.length} people`}
              color="primary"
              variant="outlined"
            />
          </Box>
        </DialogTitle>
        <DialogContent dividers>

          {folderAccessLoading ? (
            <Stack spacing={1.25}>
              {[...Array(3)].map((_, i) => (
                <Box key={i} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, px: 1.5, py: 1.1, display: 'flex', alignItems: 'center', gap: 1.25 }}>
                  <Skeleton variant="circular" width={32} height={32} />
                  <Box sx={{ flex: 1 }}>
                    <Skeleton variant="text" width="40%" />
                    <Skeleton variant="text" width="60%" />
                  </Box>
                  <Skeleton variant="rectangular" width={80} height={30} sx={{ borderRadius: 5 }} />
                </Box>
              ))}
            </Stack>
          ) : folderAccessError ? (
            <Alert severity="error">{folderAccessError}</Alert>
          ) : folderAccessRecipients.length === 0 ? (
            <Alert severity="info">No active shared access found for this folder.</Alert>
          ) : (
            <Stack spacing={1.25}>
              {folderAccessRecipients.map((entry) => (
                <Box
                  key={entry.userId}
                  sx={{
                    border: '1px solid',
                    borderColor: alpha(theme.palette.primary.main, 0.2),
                    borderRadius: 2,
                    px: 1.5,
                    py: 1.1,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 1.25,
                    bgcolor: alpha(theme.palette.background.paper, 0.75),
                    transition: 'border-color 0.2s, box-shadow 0.2s',
                    '&:hover': {
                      borderColor: alpha(theme.palette.primary.main, 0.35),
                      boxShadow: `0 0 0 1px ${alpha(theme.palette.primary.main, 0.12)}`
                    }
                  }}
                >
                  <Box sx={{ minWidth: 0, display: 'flex', alignItems: 'center', gap: 1.2, flex: 1 }}>
                    <Box
                      sx={{
                        width: 32,
                        height: 32,
                        borderRadius: '50%',
                        flexShrink: 0,
                        display: 'grid',
                        placeItems: 'center',
                        fontSize: 12,
                        fontWeight: 700,
                        color: 'primary.main',
                        bgcolor: alpha(theme.palette.primary.main, 0.14)
                      }}
                    >
                      {String((entry.name || entry.email || 'U')).trim().slice(0, 2).toUpperCase()}
                    </Box>

                    <Box sx={{ minWidth: 0 }}>
                      <Typography variant="body1" sx={{ fontWeight: 600 }}>
                        {entry.name || entry.email}
                      </Typography>
                      <Typography variant="body2" color="text.secondary" noWrap>
                        {entry.email}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        Expires: {entry.validityExpiresAt ? formatDateTime(entry.validityExpiresAt, '') : 'Never expires'}
                      </Typography>
                      {entry.sourceTeamName ? (
                        <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                          Shared via team: {entry.sourceTeamName}
                        </Typography>
                      ) : null}
                    </Box>
                  </Box>

                  <Button
                    color="error"
                    variant="outlined"
                    size="small"
                    sx={{ borderRadius: 999, minWidth: 88, textTransform: 'none', fontWeight: 600 }}
                    disabled={revokingFolderAccessUserId === String(entry.userId)}
                    onClick={() => revokeFolderRecipientAccess(entry.userId)}
                  >
                    {revokingFolderAccessUserId === String(entry.userId) ? 'Revoking...' : 'Revoke'}
                  </Button>
                </Box>
              ))}
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={closeFolderAccessDialog}>Close</Button>
        </DialogActions>
      </Dialog>

      <CsvImportDialog
        open={csvDialogOpen}
        title="Import User Vault CSV"
        headers={csvHeaders}
        rows={csvRows}
        mapping={csvMapping}
        existingTitles={(passwords || []).map((item) => item?.title)}
        onMappingChange={handleCsvMappingChange}
        importing={csvImporting}
        onClose={() => setCsvDialogOpen(false)}
        onConfirm={handleConfirmCsvImport}
      />

      <Snackbar
        open={importNotice.open}
        autoHideDuration={5000}
        onClose={() => setImportNotice((prev) => ({ ...prev, open: false }))}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
      >
        <Alert
          severity={importNotice.severity}
          variant="filled"
          onClose={() => setImportNotice((prev) => ({ ...prev, open: false }))}
          sx={{ width: '100%' }}
        >
          {importNotice.message}
        </Alert>
      </Snackbar>

    </div>
  );
};

export default AdminUserVault;
