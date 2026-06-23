import React from 'react'
import { Outlet } from 'react-router-dom'
import { FolderProvider } from '../context/FolderContext.jsx'
import { PasswordProvider } from '../context/PasswordContext.jsx'
import { TagProvider } from '../context/TagContext.jsx'

const VaultDataProviders = () => {
  return (
    <FolderProvider>
      <PasswordProvider>
        <TagProvider>
          <Outlet />
        </TagProvider>
      </PasswordProvider>
    </FolderProvider>
  )
}

export default VaultDataProviders