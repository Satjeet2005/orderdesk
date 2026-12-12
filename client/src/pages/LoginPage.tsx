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
import { DemoAccounts } from '../features/auth/DemoAccounts';
import { DEMO_PASSWORD } from '../features/auth/demoAccounts';
import { extractFieldErrors, isServerProblem } from '../features/auth/formErrors';
import { defaultRouteForRole, getSafeRedirect } from '../features/auth/redirect';
import { loginSchema, type LoginValues } from '../features/auth/schemas';
import { useAuth } from '../features/auth/useAuth';
import { useToast } from '../features/toast/useToast';

// One message for every login failure: it must not hint at which part was wrong.
const INVALID_CREDENTIALS = 'Invalid email or password';

export function LoginPage() {
  const { user, isLoading, login } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [formError, setFormError] = useState<string | null>(null);
  const singleFlight = useSingleFlight();

  const {
    register,
    handleSubmit,
    setValue,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });

  const from = (location.state as { from?: unknown } | null)?.from;

  if (isLoading) return <PageLoading />;
  // Already logged in: nothing to do here.
  if (user) return <Navigate to={getSafeRedirect(from, defaultRouteForRole(user.role))} replace />;

  const onSubmit = handleSubmit((values) =>
    singleFlight(async () => {
      setFormError(null);
      try {
        const loggedIn = await login(values.email, values.password);
        showToast(`Welcome back, ${loggedIn.name}.`, 'success');
        navigate(getSafeRedirect(from, defaultRouteForRole(loggedIn.role)), { replace: true });
      } catch (err) {
        const apiError = getApiError(err);
        if (apiError.status === 401) {
          setFormError(INVALID_CREDENTIALS);
        } else if (isServerProblem(apiError)) {
          showToast(apiError.message, 'error');
        } else {
          const { fieldErrors, leftover } = extractFieldErrors(apiError.details, [
            'email',
            'password',
          ]);
          const entries = Object.entries(fieldErrors);
          entries.forEach(([field, message], index) =>
            setError(
              field as keyof LoginValues,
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
      <h1 className="text-2xl font-semibold">Log in</h1>

      <form onSubmit={onSubmit} noValidate className="mt-4 space-y-4">
        {formError && <FormAlert message={formError} />}
        <TextField
          label="Email"
          type="email"
          autoComplete="email"
          error={errors.email?.message}
          {...register('email')}
        />
        <PasswordField
          label="Password"
          autoComplete="current-password"
          error={errors.password?.message}
          {...register('password')}
        />
        <SubmitButton pending={isSubmitting} pendingLabel="Logging in…">
          Log in
        </SubmitButton>
      </form>

      <p className="mt-4 text-sm">
        New here?{' '}
        <Link to="/register" state={location.state} className="text-orange-800 underline">
          Create an account
        </Link>
      </p>

      <DemoAccounts
        onFill={(account) => {
          setFormError(null);
          setValue('email', account.email, { shouldValidate: true });
          setValue('password', DEMO_PASSWORD, { shouldValidate: true });
        }}
      />
    </section>
  );
}
