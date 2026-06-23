import React from 'react'
import KeyIcon from '@mui/icons-material/Key'
import LockIcon from '@mui/icons-material/Lock'
import LanguageIcon from '@mui/icons-material/Language'
import EmailIcon from '@mui/icons-material/Email'
import WorkIcon from '@mui/icons-material/Work'
import AccountCircleIcon from '@mui/icons-material/AccountCircle'

export const getIcon = (icon, props = {}) => {
  switch (icon) {
    case 'key': return <KeyIcon {...props} />
    case 'web': return <LanguageIcon {...props} />
    case 'email': return <EmailIcon {...props} />
    case 'work': return <WorkIcon {...props} />
    case 'user': return <AccountCircleIcon {...props} />
    default: return <LockIcon {...props} />
  }
}

export const availableIcons = [
  { id: 'key', component: <KeyIcon /> },
  { id: 'lock', component: <LockIcon /> },
  { id: 'web', component: <LanguageIcon /> },
  { id: 'email', component: <EmailIcon /> },
  { id: 'work', component: <WorkIcon /> },
  { id: 'user', component: <AccountCircleIcon /> },
];