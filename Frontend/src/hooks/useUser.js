import { useState, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';

// Custom hook to provide user profile data
// Uses user data already fetched and cached in AuthContext
// Avoids duplicate API calls for better performance
export const useUser = () => {
  const { isLoaded, user } = useAuth();

  // No need for additional state or API calls - just return the auth context user data
  return {
    isLoaded,
    user: user ? {
      id: user._id,
      firstName: user.firstname,
      lastName: user.lastname,
      fullName: `${user.firstname} ${user.lastname}`,
      email: user.email,
      role: user.role || 'user',
      masterPasswordSalt: user.masterPasswordSalt,
      phone: user.mobile,
      imageUrl: user.imageUrl,
      gender: user.gender,
    } : null,
  };
};