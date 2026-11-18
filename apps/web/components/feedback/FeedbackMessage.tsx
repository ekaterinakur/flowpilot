import type { ReactNode } from 'react';

interface FeedbackMessageProps {
  variant: 'error' | 'success';
  children: ReactNode;
  className?: string;
}

export function FeedbackMessage({ variant, children, className = '' }: FeedbackMessageProps) {
  return (
    <div
      role={variant === 'error' ? 'alert' : 'status'}
      className={`${variant === 'error' ? 'message-error' : 'message-success'} ${className}`}
    >
      {children}
    </div>
  );
}
