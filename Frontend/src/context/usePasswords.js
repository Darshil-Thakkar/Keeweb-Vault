import { useContext } from 'react'
import { PasswordContext } from './passwordContextInstance'

export const usePasswords = () => useContext(PasswordContext)
