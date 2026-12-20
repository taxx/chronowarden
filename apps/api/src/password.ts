/**
 * Password hashing with argon2id via Bun's built-in implementation.
 *
 * Parameters follow the OWASP minimum (19 MiB memory, 2 iterations).
 */
const ARGON2_ARGS = {
  algorithm: 'argon2id',
  memoryCost: 19456,
  timeCost: 2,
} as const;

export async function hashPassword(password: string): Promise<string> {
  return Bun.password.hash(password, ARGON2_ARGS);
}

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await Bun.password.verify(password, hash);
  } catch {
    return false;
  }
}

/** Minimum/maximum accepted password lengths (in UTF-16 code units). */
export const MIN_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 1024;

/** Returns a validation error message, or `null` when the password is acceptable. */
export function validatePasswordStrength(password: unknown): string | null {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters long`;
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    return `Password must be at most ${MAX_PASSWORD_LENGTH} characters long`;
  }
  return null;
}

/** Whether a value is a string short enough to hand to the KDF safely. */
export function isPasswordWithinMax(password: unknown): password is string {
  return typeof password === 'string' && password.length <= MAX_PASSWORD_LENGTH;
}
