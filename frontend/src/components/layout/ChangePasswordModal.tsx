import React, { useState } from 'react';
import { Check, X } from 'lucide-react';
import { authApi } from '@/api/endpoints';
import { useToast } from '@/context/ToastContext';
import { Button, Input, Modal } from '@/components/ui';
import { checkPasswordPolicy } from '@/utils/format';

export function ChangePasswordModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { notifySuccess, notifyError } = useToast();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const policy = checkPasswordPolicy(newPassword);
  const matches = newPassword.length > 0 && newPassword === confirmPassword;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!policy.valid || !matches) return;
    setSubmitting(true);
    try {
      await authApi.changePassword(currentPassword, newPassword);
      notifySuccess('Password updated', 'Your password has been changed securely.');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      onClose();
    } catch (err) {
      notifyError(err, 'Password change failed');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Change password"
      description="Password must be 10–72 bytes with uppercase, lowercase, digit, and symbol."
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <Input
          label="Current password"
          type="password"
          value={currentPassword}
          onChange={(e) => setCurrentPassword(e.target.value)}
          required
          autoComplete="current-password"
        />
        <Input
          label="New password"
          type="password"
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          required
          autoComplete="new-password"
        />
        <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-slate-50 p-3 text-xs">
          {[
            ['10+ characters', policy.minLength],
            ['<= 72 bytes', policy.maxBytes],
            ['Uppercase letter', policy.hasUpper],
            ['Lowercase letter', policy.hasLower],
            ['Digit (0–9)', policy.hasDigit],
            ['Symbol (!@#…)', policy.hasSymbol],
          ].map(([label, ok]) => (
            <div key={String(label)} className="flex items-center gap-1.5">
              {ok ? (
                <Check className="h-3.5 w-3.5 text-[#1E9E63]" />
              ) : (
                <X className="h-3.5 w-3.5 text-ink-subtle" />
              )}
              <span className={ok ? 'text-ink' : 'text-ink-subtle'}>{String(label)}</span>
            </div>
          ))}
        </div>
        <Input
          label="Confirm new password"
          type="password"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          error={confirmPassword && !matches ? 'Passwords do not match.' : undefined}
          required
          autoComplete="new-password"
        />
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={!currentPassword || !policy.valid || !matches}
            loading={submitting}
          >
            Update password
          </Button>
        </div>
      </form>
    </Modal>
  );
}
