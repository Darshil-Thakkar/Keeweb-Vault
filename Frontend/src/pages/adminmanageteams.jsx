import React from 'react';
import Teams from './teams.jsx';

const AdminManageTeams = ({ toggleTheme, themeMode }) => {
  return (
    <Teams
      toggleTheme={toggleTheme}
      themeMode={themeMode}
      title="Manage Teams"
      subtitle="Manage all teams and shared access across the organization."
      showAllTeamsForAdmin
    />
  );
};

export default AdminManageTeams;