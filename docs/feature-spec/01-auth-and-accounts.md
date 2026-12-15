# 01 Auth and accounts

**Status:** done. **Apps:** api, passenger, driver, admin.

## Goal
Everyone signs in safely with one account system that knows their role.

## Scope
- Sign up with name, email, Bangladesh mobile number and password; verify with an OTP.
- Sign in with email or phone. Access token 15 minutes, refresh token 30 days, one use.
- Forgot and reset password with an OTP.
- Profile: name, home location (for Leave-Home), device token, favorites.
- Roles: passenger (sign-up), driver (created by an admin), admin (created by script).

## API
`/auth/register`, `/auth/verify`, `/auth/resend`, `/auth/login`, `/auth/refresh`, `/auth/logout`, `/auth/forgot`, `/auth/reset`, `/me`, `/me/home`, `/me/device`, `/me/favorites`.

## Acceptance checks
- A wrong password, a used refresh token and an expired OTP are refused.
- The driver app refuses non-driver accounts; the admin site refuses non-admins.
- Tests in `apps/api/test/auth.test.js` pass.
