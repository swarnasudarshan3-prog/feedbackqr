// Auth module types. Mirrors PRPs/api-contract.md (UserOut, Token). No `any`.

export type UserRole = 'admin' | 'user'

export interface User {
  id: number
  email: string
  full_name: string | null
  is_active: boolean
  is_verified: boolean
  role: UserRole
  avatar_url: string | null
  created_at: string
}

/**
 * Body of login / refresh / Google callback. The refresh token is NOT in the body: the server
 * sets it as an httpOnly cookie that JavaScript cannot read.
 */
export interface Token {
  access_token: string
  token_type: 'bearer'
}

export interface LoginFormValues {
  email: string
  password: string
}

export interface RegisterFormValues {
  full_name: string
  email: string
  password: string
  confirm_password: string
}

/** Body of POST /auth/register. */
export interface RegisterPayload {
  email: string
  password: string
  full_name?: string
}

/** Body of POST /auth/forgot-password. */
export interface ForgotPasswordPayload {
  email: string
}

/** Answer of POST /auth/forgot-password (202): identical whether or not the account exists. */
export interface ForgotPasswordResponse {
  message: string
}

/** Body of POST /auth/reset-password. The token comes from the emailed link's URL fragment. */
export interface ResetPasswordPayload {
  token: string
  password: string
}

export interface ForgotPasswordFormValues {
  email: string
}

export interface ResetPasswordFormValues {
  password: string
  confirm_password: string
}

export interface GoogleAuthUrl {
  url: string
}

/** Query of GET /auth/google/callback (code/state from Google, nonce/code_verifier from this browser). */
export interface GoogleCallbackParams {
  code: string
  state: string
  nonce: string
  code_verifier: string
}

export interface AuthContextValue {
  user: User | null
  isLoading: boolean
  login: (email: string, password: string) => Promise<void>
  register: (payload: RegisterPayload) => Promise<void>
  /** Starts a session from a Token response (login / Google callback), then loads the user. */
  loginWithToken: (token: Token) => Promise<void>
  logout: () => Promise<void>
}

/** Location state set by ProtectedRoute so login can return to the original page. */
export interface LocationFromState {
  from?: { pathname: string; search?: string; hash?: string }
}
