import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useLocation, useNavigate } from 'react-router-dom';
import { FormAlert } from '../components/FormAlert';
import { PasswordField } from '../components/PasswordField';
import { SubmitButton } from '../components/SubmitButton';
import { extractFieldErrors, isServerProblem } from '../features/auth/formErrors';
import { defaultRouteForRole, getSafeRedirect } from '../features/auth/redirect';
import { changePasswordSchema, type ChangePasswordValues } from '../features/auth/schemas';
import { useAuth } from '../features/auth/useAuth';
import { useToast } from '../features/toast/useToast';
import { useSingleFlight } from '../hooks/useSingleFlight';
import { getApiError } from '../lib/apiError';

const FIELDS = ['currentPassword', 'newPassword'] as const;

// Shown to everyone who signs in with a temporary password, and open to any logged-in user.
export function ChangePasswordPage() {
  const { user, changePassword } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [formError, setFormError] = useState<string | null>(null);
  const singleFlight = useSingleFlight();

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ChangePasswordValues>({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: { currentPassword: '', newPassword: '' },
  });

  const from = (location.state as { from?: unknown } | null)?.from;
  if (!user) return null; // ProtectedRoute guarantees a user; this only satisfies the types

  const onSubmit = handleSubmit((values) =>
    singleFlight(async () => {
      setFormError(null);
      try {
        const updated = await changePassword(values);
        showToast('Password changed.', 'success');
        navigate(getSafeRedirect(from, defaultRouteForRole(updated.role)), { replace: true });
      } catch (err) {
        const apiError = getApiError(err);
        if (isServerProblem(apiError)) {
          showToast(apiError.message, 'error');
          return;
        }
        // A wrong current password comes back as 400 with details on body.currentPassword.
        const { fieldErrors, leftover } = extractFieldErrors(apiError.details, FIELDS);
        const entries = Object.entries(fieldErrors);
        entries.forEach(([field, message], index) =>
          setError(
            field as keyof ChangePasswordValues,
            { type: 'server', message },
            { shouldFocus: index === 0 },
          ),
        );
        if (entries.length === 0 || leftover.length > 0) {
          setFormError(leftover[0] ?? apiError.message); // e.g. demo accounts: 403
        }
      }
    }),
  );

  return (
    <section className="mx-auto max-w-md">
      <h1 className="text-2xl font-semibold">Change your password</h1>
      {user.mustChangePassword && (
        <p className="mt-2 text-sm text-gray-700" role="status">
          You signed in with a temporary password. Choose your own to continue.
        </p>
      )}

      <form onSubmit={onSubmit} noValidate className="mt-4 space-y-4">
        {formError && <FormAlert message={formError} />}
        <PasswordField
          label="Current password"
          autoComplete="current-password"
          error={errors.currentPassword?.message}
          {...register('currentPassword')}
        />
        <PasswordField
          label="New password"
          autoComplete="new-password"
          hint="At least 8 characters, with a letter and a number."
          error={errors.newPassword?.message}
          {...register('newPassword')}
        />
        <SubmitButton pending={isSubmitting} pendingLabel="Changing password…">
          Change password
        </SubmitButton>
      </form>
    </section>
  );
}
