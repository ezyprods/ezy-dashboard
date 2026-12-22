'use client';

import { useAppData } from '@/lib/contexts/AppDataContext';

export function usePayments() {
  const appData = useAppData();

  return {
    payments: appData.payments,
    isLoading: appData.paymentsLoading,
    error: appData.paymentsError,
    fetchPayments: appData.fetchPayments,
    createPayment: appData.createPayment,
    updatePayment: appData.updatePayment,
    deletePayment: appData.deletePayment,
  };
}
