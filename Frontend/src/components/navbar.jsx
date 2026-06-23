import * as React from 'react';
import { styled, alpha } from '@mui/material/styles';
import useMediaQuery from '@mui/material/useMediaQuery';
import AppBar from '@mui/material/AppBar';
import Box from '@mui/material/Box';
import Toolbar from '@mui/material/Toolbar';
import IconButton from '@mui/material/IconButton';
import Button from '@mui/material/Button';
import Avatar from '@mui/material/Avatar';
import Typography from '@mui/material/Typography';
import Chip from '@mui/material/Chip';
import InputBase from '@mui/material/InputBase';
import Badge from '@mui/material/Badge';
import MenuItem from '@mui/material/MenuItem';
import Menu from '@mui/material/Menu';
import Popover from '@mui/material/Popover';
import Tooltip from '@mui/material/Tooltip';
import Skeleton from '@mui/material/Skeleton';
import MenuIcon from '@mui/icons-material/Menu';
import SearchIcon from '@mui/icons-material/Search';
import AccountCircle from '@mui/icons-material/AccountCircle';
import NotificationsIcon from '@mui/icons-material/Notifications';
import SettingsIcon from '@mui/icons-material/Settings';
import DeleteIcon from '@mui/icons-material/Delete';
import CloseIcon from '@mui/icons-material/Close';
import Drawer from '@mui/material/Drawer';
import List from '@mui/material/List';
import Divider from '@mui/material/Divider';
import ListItem from '@mui/material/ListItem';
import ListItemButton from '@mui/material/ListItemButton';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import LocalOfferIcon from '@mui/icons-material/LocalOffer';
import FolderIcon from '@mui/icons-material/Folder';
import LockIcon from '@mui/icons-material/Lock';
import Switch from '@mui/material/Switch';
import Brightness4Icon from '@mui/icons-material/Brightness4';
import Brightness7Icon from '@mui/icons-material/Brightness7';
import GridViewIcon from '@mui/icons-material/GridView';
import HistoryIcon from '@mui/icons-material/History';
import ManageAccountsIcon from '@mui/icons-material/ManageAccounts';
import ShareIcon from '@mui/icons-material/Share';
import GroupsIcon from '@mui/icons-material/Groups';
import FilterListIcon from '@mui/icons-material/FilterList';
import Checkbox from '@mui/material/Checkbox';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useUser } from '../hooks/useUser';
import { usePasswords } from '../context/usePasswords';
import { useFolders } from '../context/FolderContext';
import { useVault } from '../context/VaultContext';
import { useKeeWebWebSocket } from '../hooks/useKeeWebWebSocket';
import { vaultSvgData, themeSvgData } from '../utils/svgData';
import CachedSvg from './CachedSvg';

const logo = vaultSvgData;
const logoDark = themeSvgData;
import { flattenTags, getFolderRefId, runSearchQuery } from '../utils/searchEngine';

const SEARCH_MIN_CHARS = 1;
const safeText = (value) => String(value || '').trim();
const clampIndex = (value, max) => {
  if (max <= 0) return -1;
  if (value < 0) return max - 1;
  if (value >= max) return 0;
  return value;
};

const COMBOBOX_ID = 'navbar-search-combobox';
const LISTBOX_ID = 'navbar-search-listbox';

const Search = styled('div')(({ theme }) => ({
  position: 'relative',
  borderRadius: 999,
  backgroundColor: theme.palette.mode === 'dark' ? '#000000' : alpha(theme.palette.common.white, 0.13),
  border: `1px solid ${theme.palette.mode === 'dark' ? '#000000' : alpha(theme.palette.common.white, 0.25)}`,
  transition: 'background-color 160ms ease, border-color 160ms ease, box-shadow 180ms ease',
  '&:hover': {
    backgroundColor: theme.palette.mode === 'dark' ? alpha('#000000', 0.8) : alpha(theme.palette.common.white, 0.2),
  },
  '&:focus-within': {
    backgroundColor: theme.palette.mode === 'dark' ? '#000000' : alpha(theme.palette.common.white, 0.28),
    borderColor: alpha(theme.palette.info.light, 0.9),
    boxShadow: `0 0 0 2px ${theme.palette.mode === 'dark' ? '#272727' : alpha(theme.palette.common.white, 0.75)}, 0 0 0 5px ${alpha(theme.palette.info.main, 0.42)}`,
  },
  marginRight: theme.spacing(1),
  marginLeft: 0,
  width: '100%',
  minWidth: 0,
  flexGrow: 1,
  maxWidth: 'calc(100% - 100px)',
  [theme.breakpoints.down('sm')]: {
    marginRight: theme.spacing(0.5),
    marginLeft: theme.spacing(0.75),
    maxWidth: 'calc(100% - 120px)',
    minHeight: 34,
  },
  [theme.breakpoints.up('sm')]: {
    marginLeft: theme.spacing(3),
    marginRight: theme.spacing(2),
    width: 'min(460px, 42vw)',
    flexGrow: 1,
    maxWidth: 'none',
  },
}));

const SearchIconWrapper = styled('div')(({ theme }) => ({
  padding: theme.spacing(0, 2),
  height: '100%',
  position: 'absolute',
  pointerEvents: 'none',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  [theme.breakpoints.down('sm')]: {
    padding: theme.spacing(0, 1.4),
  },
}));

const StyledInputBase = styled(InputBase)(({ theme }) => ({
  color: alpha(theme.palette.common.white, 0.98),
  width: '100%',
  '& .MuiInputBase-input': {
    padding: theme.spacing(1.1, 1, 1.1, 0),
    paddingLeft: `calc(1em + ${theme.spacing(4)})`,
    paddingRight: theme.spacing(1),
    transition: theme.transitions.create(['background-color', 'box-shadow']),
    width: '100%',
    fontSize: '16px',
    fontWeight: 500,
    color: alpha(theme.palette.common.white, 0.98),
    WebkitTextFillColor: alpha(theme.palette.common.white, 0.98),
    '&::placeholder': {
      color: alpha(theme.palette.common.white, 0.86),
      opacity: 1,
    },
    [theme.breakpoints.down('sm')]: {
      padding: theme.spacing(0.34, 0.75, 0.34, 0),
      paddingLeft: `calc(1em + ${theme.spacing(3.4)})`,
      fontSize: '16px',
    },
  },
}));

const SearchActions = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(0.25),
  paddingRight: theme.spacing(0.5),
  [theme.breakpoints.down('sm')]: {
    paddingRight: theme.spacing(0.25),
  },
}));

const SearchDropdown = styled('div')(({ theme }) => ({
  position: 'absolute',
  top: 'calc(100% + 8px)',
  left: 0,
  right: 0,
  zIndex: theme.zIndex.modal + 1,
  borderRadius: 12,
  border: `1px solid ${alpha(theme.palette.common.white, 0.2)}`,
  backgroundColor: alpha(theme.palette.background.paper, 0.98),
  boxShadow: theme.shadows[12],
  overflow: 'hidden',
  color: theme.palette.text.primary,
  maxHeight: 360,
}));

export default function Navbar({ toggleTheme, themeMode }) {
  const { logout, isAdmin, userId, user: authUser, isLoaded, isSignedIn, apiClient } = useAuth();
  const { passwords = [] } = usePasswords() || {};
  const { folders = [] } = useFolders() || {};
  const { user } = useUser();
  const { setIsVaultUnlocked } = useVault();
  const { lastMessage } = useKeeWebWebSocket();
  const [isDrawerOpen, setDrawerOpen] = React.useState(false);
  const [notificationAnchorEl, setNotificationAnchorEl] = React.useState(null);
  const [notifications, setNotifications] = React.useState([]);
  const [searchValue, setSearchValue] = React.useState('');
  const [debouncedQuery, setDebouncedQuery] = React.useState('');
  const [searchSuggestions, setSearchSuggestions] = React.useState([]);
  const [isSearchOpen, setIsSearchOpen] = React.useState(false);
  const [isSearchLoading, setIsSearchLoading] = React.useState(false);
  const [showSearchSkeleton, setShowSearchSkeleton] = React.useState(false);
  const [activeSuggestionIndex, setActiveSuggestionIndex] = React.useState(-1);
  const [searchAnnouncement, setSearchAnnouncement] = React.useState('');
  const [searchMeta, setSearchMeta] = React.useState({
    query: '',
    total: 0,
    typoSuggestion: '',
    relatedCategories: [],
    breakdown: { password: 0, folder: 0, tag: 0 },
  });
  const [filterAnchorEl, setFilterAnchorEl] = React.useState(null);
  const [activeFilters, setActiveFilters] = React.useState({
    color: false,
    tag: false,
    folder: false,
  });
  const [selectedColor, setSelectedColor] = React.useState('');
  const isNotificationMenuOpen = Boolean(notificationAnchorEl);
  const isFilterMenuOpen = Boolean(filterAnchorEl);
  const activeFilterCount = Object.values(activeFilters).filter(Boolean).length;
  const hasColorOnlySelection = activeFilters.color && safeText(selectedColor).length > 0;
  const inputRef = React.useRef(null);
  const searchContainerRef = React.useRef(null);
  const cacheRef = React.useRef(new Map());
  const abortRef = React.useRef(null);
  const skeletonTimerRef = React.useRef(null);
  const corpusRef = React.useRef({ passwordItems: [], folderItems: [], tagItems: [] });
  const navigate = useNavigate();
  const location = useLocation();
  const currentPath = location.pathname;
  const isSmallScreen = useMediaQuery((muiTheme) => muiTheme.breakpoints.down('sm'));
  const hasOwnedEntries = Array.isArray(passwords)
    ? passwords.some((entry) => String(entry?.userId || '') === String(userId || ''))
    : false;
  const hasSharedEntries = Array.isArray(passwords)
    ? passwords.some((entry) => String(entry?.userId || '') !== String(userId || ''))
    : false;
  const isSharedOnlyExperience = !isAdmin && (
    authUser?.accessPolicy?.isSharedOnlyRecipient === true
    || (!hasOwnedEntries && hasSharedEntries)
  );

  const handleProfileMenuOpen = () => {
    navigate('/secure/profile');
  };

  const handleNotificationOpen = (event) => {
    setNotificationAnchorEl(event.currentTarget);
  };

  const handleNotificationClose = () => {
    setNotificationAnchorEl(null);
  };

  const handleDismissNotification = (id) => {
    setNotifications((prev) => prev.filter((n) => n.id !== id));
  };

  const handleFilterOpen = (event) => {
    setFilterAnchorEl(event.currentTarget);
  };

  const handleFilterClose = () => {
    setFilterAnchorEl(null);
  };

  const handleFilterToggle = (key) => {
    setActiveFilters((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const clearPasswordFilters = () => {
    setActiveFilters({ color: false, tag: false, folder: false });
    setSelectedColor('');
  };

  const clearSearch = () => {
    setSearchValue('');
    setSearchSuggestions([]);
    setSearchMeta({ query: '', total: 0, typoSuggestion: '', relatedCategories: [] });
    setIsSearchOpen(false);
    setActiveSuggestionIndex(-1);
  };

  React.useEffect(() => {
    if (!lastMessage || lastMessage.type !== 'passwordShared') return;

    const payload = (lastMessage.data && typeof lastMessage.data === 'object')
      ? lastMessage.data
      : null;
    if (!payload) return;

    const payloadRecipientId = String(payload?.recipientUserId || '').trim();
    if (payloadRecipientId && String(payloadRecipientId) !== String(userId || '')) {
      return;
    }

    const notificationId = safeText(payload?.id) || `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const actorEmail = safeText(payload?.actor?.email) || 'A user';
    const passwordTitle = safeText(payload?.password?.title) || 'a password';
    const source = safeText(payload?.share?.source).toLowerCase();
    const teamName = safeText(payload?.share?.sourceTeamName);

    const description = source === 'team' && teamName
      ? `${actorEmail} shared "${passwordTitle}" with you via team ${teamName}.`
      : `${actorEmail} shared "${passwordTitle}" with you.`;

    const notification = {
      id: notificationId,
      title: 'Password shared with you',
      description,
      icon: <ShareIcon color="primary" fontSize="small" />,
      createdAt: payload?.createdAt || new Date().toISOString()
    };

    setNotifications((prev) => {
      if (prev.some((item) => item.id === notification.id)) {
        return prev;
      }
      return [notification, ...prev].slice(0, 50);
    });
  }, [lastMessage, userId]);

  const colorOptions = React.useMemo(() => {
    const palette = new Set();
    [...(passwords || [])].forEach((entry) => {
      const color = safeText(entry?.color);
      if (color) palette.add(color);
    });
    return Array.from(palette);
  }, [passwords]);

  const corpus = React.useMemo(() => {
    const folderIndex = new Map();
    (folders || []).forEach((folder) => {
      const id = String(folder?._id || folder?.id || '').trim();
      if (!id) return;
      folderIndex.set(id, {
        id,
        title: safeText(folder?.title),
        parentId: String(folder?.parentId?._id || folder?.parentId?.id || folder?.parentId || '').trim(),
      });
    });

    const getFolderLineageTitlesLc = (folderId) => {
      const titles = [];
      const visited = new Set();
      let currentId = String(folderId || '').trim();

      while (currentId && !visited.has(currentId)) {
        visited.add(currentId);
        const current = folderIndex.get(currentId);
        if (!current) break;
        if (current.title) titles.push(current.title.toLowerCase());
        currentId = current.parentId;
      }

      return titles;
    };

    const mergedEntries = [];
    const seenIds = new Set();

    [...(passwords || [])].forEach((entry, index) => {
      const id = String(entry?._id || entry?.id || `entry-${index}`).trim();
      if (id && seenIds.has(id)) return;
      if (id) seenIds.add(id);
      mergedEntries.push(entry);
    });

    const passwordItems = Array.isArray(mergedEntries)
      ? mergedEntries.map((entry, index) => {
        const title = safeText(entry?.title);
        const username = safeText(entry?.username);
        const color = safeText(entry?.color);
        const folderTitle = safeText(entry?.folder?.title || entry?.folderName);
        const folderRefId = getFolderRefId(entry?.folder);
        const ownerUserId = String(entry?.userId || '').trim();
        const tags = flattenTags(entry?.tags);
        return {
          id: String(entry?._id || entry?.id || `entry-${index}`),
          title,
          username,
          color,
          ownerUserId,
          isShared: Boolean(ownerUserId) && ownerUserId !== String(userId || ''),
          isTrash: Boolean(entry?.isDeleted),
          folderTitle,
          tags,
          titleLc: title.toLowerCase(),
          colorLc: color.toLowerCase(),
          usernameLc: username.toLowerCase(),
          folderTitleLc: folderTitle.toLowerCase(),
          folderScopeLc: getFolderLineageTitlesLc(folderRefId),
          tagsLc: tags.map((tag) => String(tag || '').toLowerCase()),
        };
      })
      : [];

    const folderItems = Array.isArray(folders)
      ? folders.map((folder) => {
        const title = safeText(folder?.title);
        const ownerUserId = String(folder?.ownerUserId || folder?.userId || '').trim();
        return {
          id: safeText(folder?._id || folder?.id || folder?.title),
          title,
          ownerUserId,
          isShared: Boolean(ownerUserId) && ownerUserId !== String(userId || ''),
          titleLc: title.toLowerCase(),
        };
      }).filter((folder) => folder.title)
      : [];

    const tagSet = new Set();
    passwordItems.forEach((item) => item.tags.forEach((tag) => tagSet.add(tag)));

    return {
      passwordItems,
      folderItems,
      tagItems: Array.from(tagSet).map((tag) => ({ id: tag, title: tag, titleLc: String(tag).toLowerCase() })),
    };
  }, [passwords, folders, userId]);

  React.useEffect(() => {
    corpusRef.current = corpus;
  }, [corpus]);

  const renderHighlightedText = React.useCallback((text, query) => {
    const source = safeText(text);
    const q = safeText(query);
    if (!source || !q) return source;
    const lowerSource = source.toLowerCase();
    const lowerQuery = q.toLowerCase();
    const index = lowerSource.indexOf(lowerQuery);
    if (index < 0) return source;
    const before = source.slice(0, index);
    const match = source.slice(index, index + q.length);
    const after = source.slice(index + q.length);
    return (
      <>
        {before}
        <Box component="span" sx={{ fontWeight: 700, textDecoration: 'underline' }}>{match}</Box>
        {after}
      </>
    );
  }, []);

  React.useEffect(() => {
    cacheRef.current.clear();
  }, [passwords, folders, userId]);

  React.useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchValue);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchValue]);

  React.useEffect(() => {
    return () => {
      if (abortRef.current) {
        abortRef.current.abort();
      }
      if (skeletonTimerRef.current) {
        clearTimeout(skeletonTimerRef.current);
      }
    };
  }, []);

  React.useEffect(() => {
    const onGlobalShortcut = (event) => {
      const isShortcut = (event.ctrlKey || event.metaKey) && String(event.key || '').toLowerCase() === 'k';
      if (!isShortcut) return;
      event.preventDefault();
      setIsSearchOpen(true);
      inputRef.current?.focus();
      inputRef.current?.select();
    };
    window.addEventListener('keydown', onGlobalShortcut);
    return () => window.removeEventListener('keydown', onGlobalShortcut);
  }, []);

  React.useEffect(() => {
    const onClickOutside = (event) => {
      if (!searchContainerRef.current?.contains(event.target)) {
        setIsSearchOpen(false);
        setActiveSuggestionIndex(-1);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  React.useEffect(() => {
    const normalized = safeText(debouncedQuery);
    if (normalized.length < SEARCH_MIN_CHARS && !hasColorOnlySelection) {
      setIsSearchLoading(false);
      setShowSearchSkeleton(false);
      setSearchSuggestions([]);
      setSearchMeta({
        query: normalized,
        total: 0,
        typoSuggestion: '',
        relatedCategories: [],
        breakdown: { password: 0, folder: 0, tag: 0 },
      });
      setSearchAnnouncement(
        normalized.length > 0
          ? `Type at least ${SEARCH_MIN_CHARS} characters to search.`
          : 'Search is ready.'
      );
      return;
    }

    if (abortRef.current) {
      abortRef.current.abort();
    }
    const controller = new AbortController();
    abortRef.current = controller;

    const cacheKey = JSON.stringify({ q: normalized.toLowerCase(), filters: activeFilters, selectedColor });
    if (cacheRef.current.has(cacheKey)) {
      const cached = cacheRef.current.get(cacheKey);
      setSearchSuggestions(cached.suggestions);
      setSearchMeta({
        query: normalized,
        total: cached.total,
        typoSuggestion: cached.typoSuggestion,
        relatedCategories: cached.relatedCategories,
        breakdown: cached.breakdown || { password: 0, folder: 0, tag: 0 },
      });
      setSearchAnnouncement(`${cached.total} results for ${normalized}.`);
      setIsSearchOpen(true);
      setActiveSuggestionIndex(cached.suggestions.length ? 0 : -1);
      return;
    }

    setIsSearchLoading(true);
    setShowSearchSkeleton(false);
    if (skeletonTimerRef.current) clearTimeout(skeletonTimerRef.current);
    skeletonTimerRef.current = setTimeout(() => {
      setShowSearchSkeleton(true);
    }, 100);

    const doSearch = async () => {
      try {
        const result = await Promise.resolve(
          runSearchQuery(normalized, corpusRef.current, activeFilters, controller.signal, { selectedColor })
        );
        if (controller.signal.aborted) return;
        
        cacheRef.current.set(cacheKey, result);
        setSearchSuggestions(result?.suggestions || []);
        setSearchMeta({
          query: normalized,
          total: result?.total || 0,
          typoSuggestion: result?.typoSuggestion || '',
          relatedCategories: result?.relatedCategories || [],
          breakdown: result?.breakdown || { password: 0, folder: 0, tag: 0 },
        });
        setSearchAnnouncement(`${result?.total || 0} results for ${normalized}.`);
        setIsSearchOpen(true);
        setActiveSuggestionIndex(result?.suggestions?.length ? 0 : -1);
      } catch (error) {
        if (error?.name === 'AbortError') return;
        console.error('Search query failed:', error);
        setSearchSuggestions([]);
        setSearchMeta({
          query: normalized,
          total: 0,
          typoSuggestion: '',
          relatedCategories: [],
          breakdown: { password: 0, folder: 0, tag: 0 },
        });
        setSearchAnnouncement('Search failed. Try again.');
      } finally {
        if (!controller.signal.aborted) {
          setIsSearchLoading(false);
          setShowSearchSkeleton(false);
        }
      }
    };

    doSearch();

    return () => {
      controller.abort();
      if (skeletonTimerRef.current) clearTimeout(skeletonTimerRef.current);
    };
  }, [debouncedQuery, activeFilters, selectedColor, hasColorOnlySelection]);

  const currentDropdownItems = React.useMemo(() => {
    const normalized = safeText(searchValue);
    if (normalized.length >= SEARCH_MIN_CHARS || hasColorOnlySelection) {
      return searchSuggestions;
    }
    return [];
  }, [searchValue, searchSuggestions, hasColorOnlySelection]);

  const handleSuggestionSelect = React.useCallback((suggestion) => {
    if (!suggestion) return;
    const nextQuery = safeText(suggestion.primary || suggestion.title);
    setSearchValue(nextQuery);
    setIsSearchOpen(false);
    setActiveSuggestionIndex(-1);
    const target = suggestion?.target || { pathname: '/secure/passwords' };
    navigate(target.pathname || '/secure/passwords', { state: target.state || {} });
  }, [navigate]);

  const handleSearchInputKeyDown = (event) => {
    if (!isSearchOpen && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      setIsSearchOpen(true);
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveSuggestionIndex((prev) => clampIndex(prev + 1, currentDropdownItems.length));
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveSuggestionIndex((prev) => clampIndex(prev - 1, currentDropdownItems.length));
      return;
    }

    if (event.key === 'Enter') {
      if (activeSuggestionIndex >= 0 && currentDropdownItems[activeSuggestionIndex]) {
        event.preventDefault();
        handleSuggestionSelect(currentDropdownItems[activeSuggestionIndex]);
        return;
      }

      event.preventDefault();
      const trimmed = safeText(searchValue);
      if (!trimmed.length) {
        return;
      }

      const doQuickSearch = async () => {
        try {
          const result = await Promise.resolve(
            runSearchQuery(trimmed, corpusRef.current, activeFilters, null, { enforceMinLength: false, skipDelay: true, selectedColor })
          );
          if (Array.isArray(result?.suggestions) && result.suggestions.length > 0) {
            handleSuggestionSelect(result.suggestions[0]);
            return;
          }
          setSearchAnnouncement(`No results found for ${trimmed}.`);
          setIsSearchOpen(true);
          setActiveSuggestionIndex(-1);
        } catch (error) {
          console.error('Quick search failed:', error);
          setSearchAnnouncement('Search failed. Try again.');
        }
      };
      doQuickSearch();
      return;
    }

    if (event.key === 'Escape') {
      event.preventDefault();
      setIsSearchOpen(false);
      setActiveSuggestionIndex(-1);
    }
  };

  const searchValueLength = safeText(searchValue).length;
  const isBelowMinChars = searchValueLength > 0 && searchValueLength < SEARCH_MIN_CHARS;
  const shouldShowSearchDropdown = isSearchOpen && (searchValueLength > 0 || hasColorOnlySelection);

  const toggleDrawer = (open) => (event) => {
    if (
      event.type === 'keydown' &&
      (event.key === 'Tab' || event.key === 'Shift')
    ) {
      return;
    }

    setDrawerOpen(open);
  };

  const renderMenu = null;

  const notificationMenuId = 'primary-search-notification-menu';
  const filterMenuId = 'navbar-search-filter-menu';
  const renderNotificationsMenu = (
    <Drawer
      anchor="right"
      open={isNotificationMenuOpen}
      onClose={handleNotificationClose}
      PaperProps={{
        sx: { width: 320 }
      }}
    >
      <Box sx={{ p: 2 }}>
        <Typography variant="h6" sx={{ mb: 2, fontWeight: 600 }}>Notifications</Typography>
        {notifications.length === 0 ? (
          <Typography variant="body2" color="text.secondary" align="center" sx={{ py: 4 }}>
            No new notifications
          </Typography>
        ) : (
          <List disablePadding>
            {notifications.map((notification) => (
              <ListItem 
                key={notification.id}
                disablePadding 
                sx={{ mb: 1 }}
                secondaryAction={
                  <IconButton edge="end" aria-label="close" size="small" onClick={() => handleDismissNotification(notification.id)}>
                    <CloseIcon fontSize="small" />
                  </IconButton>
                }
              >
                <ListItemButton onClick={handleNotificationClose} sx={{ borderRadius: 1, alignItems: 'flex-start', pr: 6 }}>
                  <ListItemIcon sx={{ minWidth: 40, mt: 0.5 }}>
                    {notification.icon}
                  </ListItemIcon>
                  <ListItemText 
                    primary={notification.title} 
                    secondary={notification.description}
                    primaryTypographyProps={{ variant: 'subtitle2', fontWeight: 600 }}
                    secondaryTypographyProps={{ variant: 'body2', sx: { mt: 0.5 } }}
                  />
                </ListItemButton>
              </ListItem>
            ))}
          </List>
        )}
      </Box>
    </Drawer>
  );

  const DrawerList = (
    <Box
      sx={{ width: 280, height: '100%', display: 'flex', flexDirection: 'column' }}
      role="presentation"
    >


      <Box sx={{ overflowY: 'auto', flex: 1, py: 1 }} onClick={toggleDrawer(false)} onKeyDown={toggleDrawer(false)}>
        <List sx={{ px: 1 }}>
          {!isSharedOnlyExperience && (
            <ListItem disablePadding sx={{ mb: 0.5 }}>
              <ListItemButton 
                onClick={() => navigate('/secure/dashboard')}
                selected={currentPath === '/secure/dashboard'}
                sx={{
                  borderRadius: 2,
                  '&.Mui-selected': {
                    bgcolor: 'primary.main',
                    color: 'primary.contrastText',
                    '& .MuiListItemIcon-root': { color: 'primary.contrastText' },
                    '&:hover': { bgcolor: 'primary.dark' }
                  }
                }}
              >
                <ListItemIcon sx={{ minWidth: 40 }}>
                  <GridViewIcon />
                </ListItemIcon>
                <ListItemText primary="Dashboard" primaryTypographyProps={{ fontWeight: currentPath === '/secure/dashboard' ? 600 : 400 }} />
              </ListItemButton>
            </ListItem>
          )}
        </List>
        <Divider sx={{ my: 1, mx: 2 }} />
        <List sx={{ px: 1 }}>
          {[
            ...(!isSharedOnlyExperience ? [
              { text: 'Passwords', icon: <LockIcon />, path: '/secure/passwords' },
              { text: 'Folders', icon: <FolderIcon />, path: '/secure/folders' },
              { text: 'Manage Tags', icon: <LocalOfferIcon />, path: '/secure/tags' },
              { text: 'Shared with me', icon: <ShareIcon />, path: '/secure/shared' },
              { text: 'Teams', icon: <GroupsIcon />, path: '/secure/teams' }
            ] : [
              { text: 'Folders', icon: <FolderIcon />, path: '/secure/folders' },
              { text: 'Shared with me', icon: <ShareIcon />, path: '/secure/shared' }
            ]),
            ...(isAdmin ? [{ text: 'Admin', icon: <ManageAccountsIcon />, path: '/secure/admin' }] : []),
          ].map((item) => {
            const isSelected = currentPath.startsWith(item.path);
            return (
              <ListItem key={item.text} disablePadding sx={{ mb: 0.5 }}>
                <ListItemButton 
                  onClick={() => item.path && navigate(item.path)}
                  selected={isSelected}
                  sx={{
                    borderRadius: 2,
                    '&.Mui-selected': {
                      bgcolor: 'primary.main',
                      color: 'primary.contrastText',
                      '& .MuiListItemIcon-root': { color: 'primary.contrastText' },
                      '&:hover': { bgcolor: 'primary.dark' }
                    }
                  }}
                >
                  <ListItemIcon sx={{ minWidth: 40 }}>{item.icon}</ListItemIcon>
                  <ListItemText primary={item.text} primaryTypographyProps={{ fontWeight: isSelected ? 600 : 400 }} />
                </ListItemButton>
              </ListItem>
            );
          })}
        </List>
      </Box>
      <Box sx={{ mt: 'auto' }}>
      <Divider />
        <List sx={{ px: 1, py: 1 }}>
          <ListItem sx={{ mb: 0.5 }}>
            <ListItemIcon sx={{ minWidth: 40 }}>
              {themeMode === 'dark' ? <Brightness7Icon /> : <Brightness4Icon />}
            </ListItemIcon>
            <ListItemText id="switch-theme" primary="Dark Mode" />
            <Switch
              edge="end"
              onChange={toggleTheme}
              checked={themeMode === 'dark'}
              inputProps={{ 'aria-labelledby': 'switch-theme' }}
            />
          </ListItem>
          {!isSharedOnlyExperience && (
            <ListItem key="Trash" disablePadding sx={{ mb: 0.5 }}>
              <ListItemButton onClick={() => { navigate('/secure/trash'); setDrawerOpen(false); }} sx={{ borderRadius: 2 }}>
                <ListItemIcon sx={{ minWidth: 40 }}>
                  <DeleteIcon />
                </ListItemIcon>
                <ListItemText primary="Trash" />
              </ListItemButton>
            </ListItem>
          )}
          <ListItem key="Settings" disablePadding sx={{ mb: 0.5 }}>
            <ListItemButton onClick={() => { navigate('/secure/settings'); setDrawerOpen(false); }} sx={{ borderRadius: 2 }}>
              <ListItemIcon sx={{ minWidth: 40 }}>
                <SettingsIcon />
              </ListItemIcon>
              <ListItemText primary="Settings" />
            </ListItemButton>
          </ListItem>
          <ListItem key="Profile" disablePadding sx={{ display: { xs: 'block', sm: 'none' }, mb: 0.5 }}>
            <ListItemButton onClick={() => { navigate('/secure/profile'); setDrawerOpen(false); }} sx={{ borderRadius: 2 }}>
              <ListItemIcon sx={{ minWidth: 40 }}>
                <AccountCircle />
              </ListItemIcon>
              <ListItemText primary="Profile" />
            </ListItemButton>
          </ListItem>
          {!isSharedOnlyExperience && (
            <ListItem key="AuditLogs" disablePadding sx={{ mb: 0.5 }}>
              <ListItemButton onClick={() => { navigate('/secure/audit-logs'); setDrawerOpen(false); }} sx={{ borderRadius: 2 }}>
                <ListItemIcon sx={{ minWidth: 40 }}>
                  <HistoryIcon />
                </ListItemIcon>
                <ListItemText primary="Audit Logs" />
              </ListItemButton>
            </ListItem>
          )}
          <ListItem key="SignOut" disablePadding sx={{ display: { xs: 'block', sm: 'none' }, mb: 0.5 }}>
            <ListItemButton onClick={async () => { await logout(); navigate('/'); setDrawerOpen(false); }} sx={{ borderRadius: 2 }}>
              <ListItemIcon sx={{ minWidth: 40, color: 'error.main' }}>
                <LockIcon color="error" />
              </ListItemIcon>
              <ListItemText primary="Sign Out" />
            </ListItemButton>
          </ListItem>
        </List>
      </Box>
    </Box>
  );

  return (
    <Box sx={{ flexGrow: 1 }}>
      <AppBar
        position="fixed"
        sx={{
          top: 0,
          zIndex: (theme) => theme.zIndex.appBar,
          backgroundImage: 'none',
          bgcolor: (theme) => theme.palette.mode === 'dark'
            ? '#272727'
            : theme.palette.primary.main,
          borderBottom: '1px solid',
          borderBottomColor: (theme) => theme.palette.mode === 'dark'
            ? alpha(theme.palette.common.white, 0.12)
            : alpha(theme.palette.common.black, 0.16),
          backdropFilter: (theme) => theme.palette.mode === 'dark' ? 'blur(10px)' : 'none',
        }}
      >
        <Toolbar>
          <IconButton
            size="large"
            edge="start"
            color="inherit"
            aria-label="open drawer"
            sx={{ mr: 0 }}
            onClick={toggleDrawer(true)}
          >
            <MenuIcon />
          </IconButton>
          <Box
            onClick={() => navigate(isSharedOnlyExperience ? '/secure/folders' : '/secure/dashboard')}
            sx={{ display: 'flex', cursor: 'pointer', mr: { xs: 1, sm: 0 } }}
          >
            <CachedSvg
              src={logo}
              alt="Vault"
              sx={{
                height: { xs: 24, sm: 40 },
                width: 'auto',
                maxWidth: { xs: 100, sm: 'none' },
                display: themeMode === 'dark' ? 'none' : 'block',
              }}
            />
            <CachedSvg
              src={logoDark}
              alt="Vault"
              sx={{
                height: { xs: 24, sm: 40 },
                width: 'auto',
                maxWidth: { xs: 100, sm: 'none' },
                display: themeMode === 'dark' ? 'block' : 'none',
              }}
            />
          </Box>
          <Search>
            <SearchIconWrapper>
              <SearchIcon />
            </SearchIconWrapper>
            <Box
              ref={searchContainerRef}
              sx={{ display: 'flex', alignItems: 'center', position: 'relative', width: '100%' }}
            >
              <StyledInputBase
                id={COMBOBOX_ID}
                inputRef={inputRef}
                autoComplete="off"
                value={searchValue}
                onFocus={() => setIsSearchOpen(true)}
                onKeyDown={handleSearchInputKeyDown}
                onChange={(event) => {
                  setSearchValue(event.target.value);
                  setIsSearchOpen(true);
                  setActiveSuggestionIndex(-1);
                }}
                placeholder={isSmallScreen ? 'Search' : 'Search passwords, folders, and tags'}
                inputProps={{
                  'aria-label': 'search in vault',
                  role: 'combobox',
                  'aria-expanded': isSearchOpen,
                  'aria-controls': LISTBOX_ID,
                  'aria-activedescendant': activeSuggestionIndex >= 0
                    ? `${LISTBOX_ID}-option-${activeSuggestionIndex}`
                    : undefined,
                  'aria-autocomplete': 'list',
                  autoComplete: 'off',
                  autoCorrect: 'off',
                  autoCapitalize: 'none',
                  spellCheck: 'false',
                }}
              />
              <SearchActions>
                {searchValue ? (
                  <Tooltip title="Clear search">
                    <IconButton
                      size="large"
                      aria-label="clear search"
                      onClick={clearSearch}
                      sx={{
                        color: 'inherit',
                        minWidth: { xs: 34, sm: 44 },
                        minHeight: { xs: 34, sm: 44 }
                      }}
                    >
                      <CloseIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                ) : null}
                <Tooltip title="Password filters">
                  <IconButton
                    id={filterMenuId}
                    size="small"
                    color="inherit"
                    aria-label="search filters"
                    aria-controls={isFilterMenuOpen ? filterMenuId : undefined}
                    aria-haspopup="true"
                    aria-expanded={isFilterMenuOpen ? 'true' : undefined}
                    onClick={handleFilterOpen}
                    sx={{
                      border: `1px solid ${alpha('#fff', 0.35)}`,
                      bgcolor: activeFilterCount > 0 ? alpha('#fff', 0.15) : 'transparent',
                      minWidth: { xs: 30, sm: 40 },
                      minHeight: { xs: 30, sm: 40 },
                    }}
                  >
                    <Badge
                      color="secondary"
                      badgeContent={activeFilterCount}
                      overlap="circular"
                      invisible={activeFilterCount <= 0}
                    >
                      <FilterListIcon fontSize="small" />
                    </Badge>
                  </IconButton>
                </Tooltip>
              </SearchActions>

              {shouldShowSearchDropdown ? (
                <SearchDropdown>
                  {showSearchSkeleton ? (
                    <Box sx={{ p: 1.5 }}>
                      <Skeleton variant="rounded" height={24} sx={{ mb: 1 }} />
                      <Skeleton variant="rounded" height={24} sx={{ mb: 1 }} />
                      <Skeleton variant="rounded" height={24} />
                    </Box>
                  ) : null}

                  {!showSearchSkeleton && isBelowMinChars ? (
                    <Box sx={{ p: 1.5 }}>
                      <Typography variant="body2" color="text.secondary">
                        Press Enter to search for "{safeText(searchValue)}"
                      </Typography>
                    </Box>
                  ) : null}

                  {!showSearchSkeleton && !isBelowMinChars ? (
                    <List id={LISTBOX_ID} role="listbox" dense disablePadding sx={{ maxHeight: 250, overflowY: 'auto' }}>
                      {currentDropdownItems.map((item, index) => (
                        <ListItemButton
                          key={item.id}
                          id={`${LISTBOX_ID}-option-${index}`}
                          role="option"
                          aria-selected={activeSuggestionIndex === index}
                          selected={activeSuggestionIndex === index}
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => handleSuggestionSelect(item)}
                        >
                          <Box sx={{ width: '100%', display: 'flex', alignItems: 'center', gap: 1.5 }}>
                            <ListItemIcon sx={{ minWidth: 'auto' }}>
                              {item.kind === 'password' ? (
                                <Avatar sx={{ width: 28, height: 28, bgcolor: item.target?.color || 'primary.main' }}>
                                  <LockIcon sx={{ fontSize: 16, color: '#ffffff' }} />
                                </Avatar>
                              ) : item.kind === 'folder' ? (
                                <Avatar sx={{ width: 28, height: 28, bgcolor: 'action.selected' }}>
                                  <FolderIcon sx={{ fontSize: 16, color: 'text.secondary' }} />
                                </Avatar>
                              ) : item.kind === 'tag' ? (
                                <Avatar sx={{ width: 28, height: 28, bgcolor: 'action.selected' }}>
                                  <LocalOfferIcon sx={{ fontSize: 16, color: 'text.secondary' }} />
                                </Avatar>
                              ) : null}
                            </ListItemIcon>
                            <ListItemText
                              primary={renderHighlightedText(item.primary || item.title || 'Unknown entry', searchValue)}
                              secondary={item.secondary || item.folderTitle || ''}
                              primaryTypographyProps={{ noWrap: true }}
                              secondaryTypographyProps={{ noWrap: true }}
                            />
                          </Box>
                        </ListItemButton>
                      ))}

                      {!isSearchLoading && currentDropdownItems.length === 0 && safeText(searchValue).length >= SEARCH_MIN_CHARS ? (
                        <Box sx={{ p: 1.5 }}>
                          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                            No results found for "{searchMeta.query}".
                          </Typography>
                          {searchMeta.typoSuggestion ? (
                            <Button
                              size="small"
                              onClick={() => setSearchValue(searchMeta.typoSuggestion)}
                              sx={{ textTransform: 'none', mr: 1 }}
                            >
                              Did you mean "{searchMeta.typoSuggestion}"?
                            </Button>
                          ) : null}
                        </Box>
                      ) : null}
                    </List>
                  ) : null}
                </SearchDropdown>
              ) : null}
            </Box>
          </Search>
          <Box sx={{ flexGrow: 1 }} />
          <Box sx={{ display: { xs: 'flex', sm: 'none' }, mr: 0.5 }}>
            <IconButton
              size="large"
              aria-label="show notifications"
              color="inherit"
              aria-controls={notificationMenuId}
              aria-haspopup="true"
              onClick={handleNotificationOpen}
            >
              <Badge badgeContent={notifications.length} color="error">
                <NotificationsIcon />
              </Badge>
            </IconButton>
          </Box>
          <Box sx={{ display: { xs: 'none', sm: 'flex' } }}>
            <IconButton
              size="large"
              aria-label="show 1 new notifications"
              color="inherit"
              aria-controls={notificationMenuId}
              aria-haspopup="true"
              onClick={handleNotificationOpen}
            >
              <Badge badgeContent={notifications.length} color="error">
                <NotificationsIcon />
              </Badge>
            </IconButton>
            <IconButton
              size="large"
              edge="end"
              aria-label="account of current user"
              onClick={handleProfileMenuOpen}
              color="inherit"
            >
              <AccountCircle />
            </IconButton>
          </Box>
        </Toolbar>
      </AppBar>
      <Toolbar />
      <Drawer open={isDrawerOpen} onClose={toggleDrawer(false)} ModalProps={{ disableScrollLock: true }}>
        {DrawerList}
      </Drawer>
      <Menu
        id={filterMenuId}
        anchorEl={filterAnchorEl}
        open={isFilterMenuOpen}
        onClose={handleFilterClose}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        PaperProps={{
          sx: {
            minWidth: { xs: 'calc(100vw - 24px)', sm: 300 },
            maxWidth: { xs: 'calc(100vw - 24px)', sm: 340 },
            width: { xs: 'calc(100vw - 24px)', sm: 'auto' },
            borderRadius: 2,
          },
        }}
      >
        <Box sx={{ px: 1.5, py: 1.25, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
          <Box>
            <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>Filter Passwords</Typography>
          </Box>
          {activeFilterCount > 0 ? (
            <Button size="small" onClick={clearPasswordFilters} sx={{ textTransform: 'none', minWidth: 'auto', px: 1 }}>
              Clear
            </Button>
          ) : null}
        </Box>
        <Divider />
        <MenuItem onClick={() => handleFilterToggle('tag')} selected={activeFilters.tag}>
          <Checkbox checked={activeFilters.tag} tabIndex={-1} disableRipple sx={{ p: 0.5, mr: 1 }} />
          <Typography variant="body2">Filter by Tag</Typography>
        </MenuItem>
        <MenuItem onClick={() => handleFilterToggle('folder')} selected={activeFilters.folder}>
          <Checkbox checked={activeFilters.folder} tabIndex={-1} disableRipple sx={{ p: 0.5, mr: 1 }} />
          <Typography variant="body2">Filter by Folder</Typography>
        </MenuItem>
        <Divider />
        <Box sx={{ px: 1.5, py: 1 }}>
          <Typography variant="caption" color="text.secondary">Color</Typography>
          <Box sx={{ mt: 0.75, display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
            <Chip
              size="small"
              label="Any"
              variant={!activeFilters.color ? 'filled' : 'outlined'}
              onClick={() => {
                setSelectedColor('');
                setActiveFilters((prev) => ({ ...prev, color: false }));
              }}
            />
            {colorOptions.slice(0, 20).map((color) => {
              const isSelectedColor = String(selectedColor || '').toLowerCase() === String(color || '').toLowerCase();
              return (
                <Chip
                  key={`color-${color}`}
                  size="small"
                  label={color}
                  variant={isSelectedColor ? 'filled' : 'outlined'}
                  onClick={() => {
                    setSelectedColor(color);
                    setActiveFilters((prev) => ({ ...prev, color: true }));
                  }}
                  icon={<Box sx={{ width: 10, height: 10, borderRadius: '50%', border: '1px solid rgba(0,0,0,0.2)', backgroundColor: color }} />}
                  sx={{ maxWidth: '100%' }}
                />
              );
            })}
          </Box>
        </Box>
      </Menu>
      <Box
        sx={{
          position: 'absolute',
          width: 1,
          height: 1,
          p: 0,
          m: -1,
          overflow: 'hidden',
          clip: 'rect(0 0 0 0)',
          whiteSpace: 'nowrap',
          border: 0,
        }}
        aria-live="polite"
      >
        {searchAnnouncement}
      </Box>
      {renderMenu}
      {renderNotificationsMenu}
    </Box>
  );
}
