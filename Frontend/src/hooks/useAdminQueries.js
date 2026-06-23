import { useQuery } from '@tanstack/react-query';

export const useAdminAnalytics = (apiClient, enabled = true) => {
  return useQuery({
    queryKey: ['adminAnalytics'],
    queryFn: async () => {
      const response = await apiClient.get('/api/admin/analytics');
      const data = response.data;
      if (data && (data.success || data.users || data.audit)) {
        return data.success !== undefined ? data.data : data;
      }
      throw new Error(data?.message || 'Failed to load analytics');
    },
    enabled,
    staleTime: 60_000,
  });
};

export const useAdminAuditLogs = (apiClient, filters, limit, page, enabled = true) => {
  return useQuery({
    queryKey: ['adminAuditLogs', filters, limit, page],
    queryFn: async () => {
      const response = await apiClient.get('/api/admin/audit-logs', {
        params: { ...filters, limit, page }
      });
      if (response.data?.success) {
        return {
          data: response.data.data || [],
          totalItems: response.data.pagination?.total || response.data.pagination?.totalItems || 0,
          totalPages: response.data.pagination?.totalPages || 1
        };
      }
      throw new Error(response.data?.message || 'Failed to load global audit logs');
    },
    enabled,
    staleTime: 60_000,
    keepPreviousData: true
  });
};

export const useAdminUsers = (apiClient, filters, limit, page, enabled = true) => {
  return useQuery({
    queryKey: ['adminUsers', filters, limit, page],
    queryFn: async () => {
      const response = await apiClient.get('/api/admin/users', {
        params: { ...filters, limit, page }
      });
      if (response.data?.success) {
        return {
          data: response.data.data || [],
          totalItems: response.data.pagination?.total || response.data.pagination?.totalItems || 0,
          totalPages: response.data.pagination?.totalPages || 1
        };
      }
      throw new Error(response.data?.message || 'Failed to load users');
    },
    enabled,
    staleTime: 60_000,
    keepPreviousData: true
  });
};
