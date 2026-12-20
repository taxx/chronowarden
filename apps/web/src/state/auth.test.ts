import { beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('../api/auth', () => ({
  authApi: {
    state: vi.fn(),
    me: vi.fn(),
    setup: vi.fn(),
    register: vi.fn(),
    login: vi.fn(),
    logout: vi.fn(),
  },
}));
vi.mock('../api/settings', () => ({
  settingsApi: { get: vi.fn(), patch: vi.fn() },
}));

import { authApi } from '../api/auth';
import { ApiError } from '../api/client';
import { settingsApi } from '../api/settings';
import type { SettingsRow, User } from '../api/types';
import {
  bytesToBase64,
  dekToMnemonic,
  encryptString,
  generateDek,
  hashRecoveryPhrase,
} from '../lib/crypto';
import { useAuthStore } from './auth';

const mockedAuth = {
  state: vi.mocked(authApi.state),
  me: vi.mocked(authApi.me),
  login: vi.mocked(authApi.login),
};
const mockedSettings = {
  get: vi.mocked(settingsApi.get),
};

function user(id: string, email: string): User {
  return {
    id,
    email,
    role: 'user',
    status: 'approved',
    full_name: null,
    created_at: '2026-01-01T00:00:00Z',
  };
}

function settingsRow(
  userId: string,
  overrides: Partial<SettingsRow> = {},
): SettingsRow {
  return {
    id: `settings-${userId}`,
    user_id: userId,
    encrypted_dek: 'wrapped-dek',
    kek_salt: 'salt',
    kek_iterations: 310_000,
    recovery_hash: null,
    encrypted_data: '',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: null,
    ...overrides,
  };
}

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  useAuthStore.setState({
    status: 'loading',
    user: null,
    dek: null,
    hasUsers: true,
    pendingRecoveryPhrase: null,
    error: null,
  });
});

describe('auth DEK cache', () => {
  test('migrates a legacy cw_dek to a per-user key after reload without asking for the passphrase', async () => {
    const dek = generateDek();
    const userA = user('user-a', 'a@example.com');
    const encrypted = await encryptString(JSON.stringify({ ok: true }), dek);

    localStorage.setItem('cw_dek', bytesToBase64(dek));
    mockedAuth.me.mockResolvedValue(userA);
    mockedSettings.get.mockResolvedValue(
      settingsRow(userA.id, { encrypted_data: encrypted }),
    );

    await useAuthStore.getState().bootstrap();

    expect(useAuthStore.getState().status).toBe('ready');
    expect(bytesToBase64(useAuthStore.getState().dek!)).toBe(bytesToBase64(dek));
    expect(localStorage.getItem(`cw_dek:${userA.id}`)).toBe(bytesToBase64(dek));
    expect(localStorage.getItem('cw_dek')).toBeNull();
  });

  test('migrates a legacy key using the recovery hash when no settings payload exists yet', async () => {
    const dek = generateDek();
    const userA = user('user-a', 'a@example.com');
    const recoveryHash = await hashRecoveryPhrase(dekToMnemonic(dek));

    localStorage.setItem('cw_dek', bytesToBase64(dek));
    mockedAuth.me.mockResolvedValue(userA);
    mockedSettings.get.mockResolvedValue(
      settingsRow(userA.id, { recovery_hash: recoveryHash }),
    );

    await useAuthStore.getState().bootstrap();

    expect(useAuthStore.getState().status).toBe('ready');
    expect(bytesToBase64(useAuthStore.getState().dek!)).toBe(bytesToBase64(dek));
    expect(localStorage.getItem(`cw_dek:${userA.id}`)).toBe(bytesToBase64(dek));
    expect(localStorage.getItem('cw_dek')).toBeNull();
  });

  test('keeps a verified per-user cached DEK on reload', async () => {
    const dek = generateDek();
    const userA = user('user-a', 'a@example.com');
    const encrypted = await encryptString(JSON.stringify({ ok: true }), dek);

    localStorage.setItem(`cw_dek:${userA.id}`, bytesToBase64(dek));
    mockedAuth.me.mockResolvedValue(userA);
    mockedSettings.get.mockResolvedValue(
      settingsRow(userA.id, { encrypted_data: encrypted }),
    );

    await useAuthStore.getState().bootstrap();

    expect(useAuthStore.getState().status).toBe('ready');
    expect(bytesToBase64(useAuthStore.getState().dek!)).toBe(bytesToBase64(dek));
  });

  test('does not reuse another account legacy DEK when a different user logs in', async () => {
    const dekA = generateDek();
    const userA = user('user-a', 'a@example.com');
    const userB = user('user-b', 'b@example.com');

    localStorage.setItem('cw_dek', bytesToBase64(dekA));
    localStorage.setItem(`cw_dek:${userA.id}`, bytesToBase64(dekA));
    mockedAuth.login.mockResolvedValue({ token: 'token-b', user: userB });
    mockedSettings.get.mockResolvedValue(
      settingsRow(userB.id, {
        encrypted_data: await encryptString('{}', generateDek()),
      }),
    );

    await useAuthStore.getState().login('b@example.com', 'password123');

    expect(useAuthStore.getState().status).toBe('needs-passphrase');
    expect(useAuthStore.getState().dek).toBeNull();
    expect(localStorage.getItem('cw_dek')).toBeNull();
    expect(localStorage.getItem(`cw_dek:${userA.id}`)).toBeNull();
    expect(localStorage.getItem(`cw_dek:${userB.id}`)).toBeNull();
  });

  test('drops a stale or tampered cached DEK instead of trusting it', async () => {
    const userA = user('user-a', 'a@example.com');
    localStorage.setItem(`cw_dek:${userA.id}`, bytesToBase64(generateDek()));
    mockedAuth.me.mockResolvedValue(userA);
    mockedSettings.get.mockResolvedValue(
      settingsRow(userA.id, {
        encrypted_data: await encryptString('{}', generateDek()),
      }),
    );

    await useAuthStore.getState().bootstrap();

    expect(useAuthStore.getState().status).toBe('needs-passphrase');
    expect(localStorage.getItem(`cw_dek:${userA.id}`)).toBeNull();
  });

  test('clears cached DEKs when the session is no longer authenticated', async () => {
    const dek = generateDek();
    localStorage.setItem('cw_dek:user-a', bytesToBase64(dek));
    localStorage.setItem('cw_dek', bytesToBase64(dek));
    mockedAuth.me.mockRejectedValue(new ApiError(401, 'UNAUTHENTICATED', 'Not authenticated'));
    mockedAuth.state.mockResolvedValue({ has_users: true });

    await useAuthStore.getState().bootstrap();

    expect(useAuthStore.getState().status).toBe('unauthenticated');
    expect(localStorage.length).toBe(0);
  });
});
