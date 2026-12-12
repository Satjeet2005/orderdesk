import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { FormAlert } from '../components/FormAlert';
import { PageLoading } from '../components/PageLoading';
import { PasswordField } from '../components/PasswordField';
import { SubmitButton } from '../components/SubmitButton';
import { TextField } from '../components/TextField';
import { useSingleFlight } from '../hooks/useSingleFlight';
import { getApiError } from '../lib/apiError';
import { extractFieldErrors, isServerProblem } from '../features/auth/formErrors';
import { defaultRouteForRole, getSafeRedirect } from '../features/auth/redirect';
import { registerSchema, type RegisterValues } from '../features/auth/schemas';
import { useAuth } from '../features/auth/useAuth';
import { useToast } from '../features/toast/useToast';

const FIELDS = ['name', 'email', 'password'] as const;

export function RegisterPage() {
  const { user, isLoading, register: registerAccount } = useAuth();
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
  } = useForm<RegisterValues>({
    resolver: zodResolver(registerSchema),
    defaultValues: { name: '', email: '', password: '' },
  });

  const from = (location.state as { from?: unknown } | null)?.from;

  if (isLoading) return <PageLoading />;
  if (user) return <Navigate to={getSafeRedirect(from, defaultRouteForRole(user.role))} replace />;

  const onSubmit = handleSubmit((values) =>
    singleFlight(async () => {
      setFormError(null);
      try {
        const created = await registerAccount(values.name, values.email, values.password);
        showToast(`Account created. Welcome to OrderDesk, ${created.name}!`, 'success');
        navigate(getSafeRedirect(from, defaultRouteForRole(created.role)), { replace: true });
      } catch (err) {
        const apiError = getApiError(err);
        if (apiError.status === 409) {
          // Email already registered: attach it to the field so it can be fixed in place.
          setError(
            'email',
            {
              type: 'server',
              message: 'An account with this email already exists. Try logging in.',
            },
            { shouldFocus: true },
          );
        } else if (isServerProblem(apiError)) {
          showToast(apiError.message, 'error');
        } else {
          const { fieldErrors, leftover } = extractFieldErrors(apiError.details, FIELDS);
          const entries = Object.entries(fieldErrors);
          entries.forEach(([field, message], index) =>
            setError(
              field as keyof RegisterValues,
              { type: 'server', message },
              { shouldFocus: index === 0 },
            ),
          );
          if (entries.length === 0 || leftover.length > 0)
            setFormError(leftover[0] ?? apiError.message);
        }
      }
    }),
  );

  return (
    <section className="mx-auto max-w-md">
      <h1 className="text-2xl font-semibold">Create an account</h1>

      <form onSubmit={onSubmit} noValidate className="mt-4 space-y-4">
        {formError && <FormAlert message={formError} />}
        <TextField
          label="Name"
          autoComplete="name"
          error={errors.name?.message}
          {...register('name')}
        />
        <TextField
          label="Email"
          type="email"
          autoComplete="email"
          error={errors.email?.message}
          {...register('email')}
        />
        <PasswordField
          label="Password"
          autoComplete="new-password"
          hint="At least 8 characters, with a letter and a number."
          error={errors.password?.message}
          {...register('password')}
        />
        <SubmitButton pending={isSubmitting} pendingLabel="Creating account…">
          Create account
        </SubmitButton>
      </form>

      <p className="mt-4 text-sm">
        Already have an account?{' '}
        <Link to="/login" state={location.state} className="text-orange-800 underline">
          Log in
        </Link>
      </p>
    </section>
  );
}
