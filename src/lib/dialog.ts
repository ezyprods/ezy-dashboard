'use client';
import { toast } from 'sonner';

export type DialogOptions = {
  type: 'confirm' | 'prompt';
  title?: string;
  message: string;
  defaultValue?: string;
  onConfirm?: (value?: string) => void;
  onCancel?: () => void;
};

type DialogListener = (options: DialogOptions) => void;

export const setDialogListener = (l: DialogListener) => {
  // Not used directly anymore, keeping signature for backwards compatibility
};

export const customConfirm = (message: string, title?: string): Promise<boolean> => {
  return new Promise((resolve) => {
    if (typeof window === 'undefined') {
      resolve(false);
      return;
    }
    
    let handled = false;

    const event = new CustomEvent('custom-dialog', {
      detail: {
        type: 'confirm',
        title,
        message,
        onConfirm: () => {
          if (handled) return;
          handled = true;
          resolve(true);
        },
        onCancel: () => {
          if (handled) return;
          handled = true;
          resolve(false);
        },
      }
    });
    window.dispatchEvent(event);
  });
};

export const customPrompt = (message: string, defaultValue?: string, title?: string): Promise<string | null> => {
  return new Promise((resolve) => {
    if (typeof window === 'undefined') {
      resolve(null);
      return;
    }
    
    let handled = false;

    const event = new CustomEvent('custom-dialog', {
      detail: {
        type: 'prompt',
        title,
        message,
        defaultValue,
        onConfirm: (val: string | undefined) => {
          if (handled) return;
          handled = true;
          resolve(val || null);
        },
        onCancel: () => {
          if (handled) return;
          handled = true;
          resolve(null);
        },
      }
    });
    window.dispatchEvent(event);
  });
};



export const customAlert = (message: string) => {
  // Fallos y datos que faltan nunca deben salir en verde
  if (/error|inválid|no se (pud|ha pod|encontr)|no tiene|no hay|debes|por favor|falt[ae]|fall[óo]/i.test(message)) {
    toast.error(message);
  } else {
    toast.success(message);
  }
};
